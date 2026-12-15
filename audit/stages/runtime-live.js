// Stage 5: the real session engine with the live gateway and the QA key. Spoken questions are
// streamed in real time exactly as the app's capture delivers them (24 kHz, 100 ms chunks), then
// the answer the user would see is checked: one answer per question, on topic, quickly.
// A normal run uses 2 spoken questions; --full-speech adds accents, noise, F9, profiles, Hindi.
const { loadRuntime } = require('../lib/runtime-driver');
const speech = require('../lib/speech');
const { codingQuestionPng } = require('../lib/images');
const { questions } = require('../fixtures/questions');
const { assert, waitFor, sleep } = require('../lib/harness');
const fs = require('node:fs');
const path = require('node:path');

const FULL = process.env.HINTIO_AUDIT_FULL_SPEECH === '1';
const SCREENSHOT_PROMPT = fs
    .readFileSync(path.join(__dirname, '..', '..', 'src/utils/renderer.js'), 'utf8')
    .match(/const MANUAL_SCREENSHOT_PROMPT = `([\s\S]*?)`;/)[1];

async function run(audit, ctx) {
    const rt = loadRuntime({ logFile: ctx.logFile });
    const { observer } = rt;
    let lastSpeechEnd = 0;
    const delays = [];

    const start = async (profile = 'interview', language = 'en-US') => {
        rt.newSender();
        const r = await rt.invoke('initialize-gemini', ctx.qaKey, '', profile, language);
        assert(r?.success, `session did not start: ${r?.error || observer.lastStatus()}`);
    };
    // Waits until the app has gone quiet: answers finished and back to listening.
    const settle = async (mark, expected, timeoutMs) => {
        await waitFor(
            () => {
                const s = observer.since(mark);
                const lastAt = observer.events.at(-1)?.at || 0;
                return s.answers.length >= expected && Date.now() - lastAt > 3500 && !/processing/i.test(observer.lastStatus());
            },
            { timeoutMs, label: `${expected} answer(s) and the app back to listening (last status "${observer.lastStatus()}")` }
        );
        return observer.since(mark);
    };
    async function ask(q, { channel = 'send-audio-content' } = {}) {
        const clip = speech.buildClip({ ...q, leadMs: 500, tailMs: 1500 });
        const gap = lastSpeechEnd + 6800 - Date.now();
        if (gap > 0) await sleep(gap);
        const mark = observer.mark();
        const started = Date.now();
        await speech.streamPcm(clip.pcm, data => rt.invoke(channel, { data, mimeType: 'audio/pcm;rate=24000' }));
        const speechEnd = started + clip.durationMs - 1500;
        lastSpeechEnd = speechEnd;
        if (!q.answers) {
            await sleep(5000);
            return observer.since(mark);
        }
        const result = await settle(mark, q.answers, 45_000);
        result.delay = result.answers[0].startedAt - speechEnd;
        return result;
    }
    const checkQuestion = (q, options) =>
        audit.check(
            `${q.id}: ${q.answers ? `${q.answers} on-topic answer${q.answers > 1 ? 's' : ''}` : 'no answer'} (${q.voice}${q.noise ? ', noisy' : ''})`,
            async () => {
                const r = await ask(q, options);
                const answers = r.answers.map(a => a.text);
                if (!q.answers) {
                    assert(!answers.length, `answered nothing with: ${answers[0]?.slice(0, 120)}`);
                    return 'stayed quiet';
                }
                assert(answers.length === q.answers, `${answers.length} answers for ${q.answers} question(s): ${r.turns.map(t => t.transcription).join(' | ')}`);
                const text = answers.join(' ').toLowerCase();
                assert(q.answerAny.some(w => text.includes(w)), `answer looks off topic: "${answers[0].slice(0, 160)}"`);
                // A follow-up re-saves the turn with the whole question, so the last turn is it.
                const heard = r.turns.at(-1)?.transcription || '';
                const recall = speech.wordRecall(heard, q.expect);
                assert(recall >= 0.5, `heard "${heard}"`);
                // With pauses the first part is answered while the speaker is still going.
                if (!q.parts.some(p => typeof p === 'object')) delays.push(r.delay);
                return `answer began ${r.delay} ms after the speaker stopped; heard "${heard.slice(0, 80)}"`;
            },
            { timeoutMs: 120_000 }
        );

    try {
        await audit.check('a session starts with the QA key', () => start());

        const lean = ['indian-accent-tech', 'british-behavioural-pauses'];
        const full = ['short-concept', 'casual-filler', 'coding-ask', 'cafe-babble-8db', 'quiet-speaker', 'back-to-back', 'long-monologue', 'silence-only', 'noise-only'];
        for (const id of FULL ? [...lean, ...full] : lean) await checkQuestion(questions.find(q => q.id === id));

        await audit.check('a typed question gets an on-topic answer', async () => {
            const mark = observer.mark();
            const r = await rt.invoke('send-text-message', 'What is the CAP theorem? Answer briefly.', 'interview');
            assert(r.success, r.error);
            const s = await settle(mark, 1, 40_000);
            assert(/consisten|availab|partition/i.test(s.answers[0].text), 'off topic: ' + s.answers[0].text.slice(0, 120));
        });

        await audit.check('a screenshot of a coding problem gets working code', async () => {
            const mark = observer.mark();
            const png = (await codingQuestionPng()).toString('base64');
            const r = await rt.invoke('send-image-content', { data: png, prompt: SCREENSHOT_PROMPT });
            assert(r?.success, `screenshot failed: ${r?.error}`);
            const s = await settle(mark, 1, 90_000);
            const text = s.answers.at(-1).text;
            assert(/two_sum|enumerate|hash|dict|\{\}/i.test(text), 'no solution: ' + text.slice(0, 160));
            audit.metric('screenshot answer complete', s.answers.at(-1).updatedAt - mark.at);
        });

        if (FULL) {
            await audit.check(
                'F9 capture: a question with long pauses comes back as one answer',
                async () => {
                    const q = questions.find(x => x.id === 'sales-pricing');
                    const mark = observer.mark();
                    rt.runtime.toggleQuestionCapture();
                    const clip = speech.buildClip({ ...q, parts: [q.parts[0], { pause: 3500 }, q.parts[2]], leadMs: 300, tailMs: 800 });
                    await speech.streamPcm(clip.pcm, data => rt.invoke('send-audio-content', { data, mimeType: 'audio/pcm' }));
                    assert(!observer.since(mark).answers.length, 'answered while still capturing');
                    rt.runtime.toggleQuestionCapture();
                    const s = await settle(mark, 1, 45_000);
                    assert(s.answers.length === 1, `${s.answers.length} answers`);
                    assert(/seat|pric|discount/i.test(s.answers[0].text), 'off topic');
                    lastSpeechEnd = Date.now();
                },
                { timeoutMs: 120_000 }
            );

            await rt.invoke('close-session');
            await audit.check('sales profile session answers a pricing question', async () => {
                await start('sales');
                const q = questions.find(x => x.id === 'sales-pricing');
                const r = await ask(q);
                assert(r.answers.length === 1, `${r.answers.length} answers`);
                assert(q.answerAny.some(w => r.answers[0].text.toLowerCase().includes(w)), 'off topic');
            }, { timeoutMs: 120_000 });

            await rt.invoke('close-session');
            await audit.check('a Hindi session hears Hindi and answers', async () => {
                await start('interview', 'hi-IN');
                const r = await ask({ id: 'hindi', voice: 'hi-IN-MadhurNeural', parts: ['आपने पिछली कंपनी क्यों छोड़ी?'], answers: 1, answerAny: [''], expect: '' });
                assert(r.answers.length === 1, `${r.answers.length} answers`);
                assert(/[ऀ-ॿ]/.test(r.turns.map(t => t.transcription).join(' ')), 'did not hear Hindi');
            }, { timeoutMs: 120_000 });
        }

        await audit.check('ending the session closes it at the gateway', async () => {
            const r = await rt.invoke('close-session');
            assert(r.success, r.error);
        });

        if (delays.length) {
            audit.metric('spoken answer starts after speaker stops (median)', [...delays].sort((a, b) => a - b)[Math.floor(delays.length / 2)]);
            const slow = delays.filter(d => d > 4000).length;
            if (slow) audit.finding(`${slow} of ${delays.length} spoken answers started more than 4 s after the speaker stopped`);
        }

        await audit.check('no programming errors in the app log', () => {
            const bad = rt.appLog.lines.filter(l => /TypeError|ReferenceError|RangeError|is not a function|Cannot read prop/i.test(l.text));
            assert(!bad.length, bad.slice(0, 5).map(l => l.text.slice(0, 300)).join('\n'));
            const served = rt.appLog.lines.filter(l => /\[STT\]|\[GroqSTT\]/.test(l.text) && /error|fail/i.test(l.text)).length;
            if (served) audit.finding(`${served} speech errors in the app log (see runtime-live-app.log)`);
        });
    } finally {
        await rt.invoke('close-session').catch(() => {});
        rt.cleanup();
    }
}

module.exports = { run };
