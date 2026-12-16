// Stage 3: the real session engine (src/utils/providerRuntime.js and everything it uses) against
// a local fake gateway, so every failure can be forced: speech or answer service busy, down,
// silent or stalled, broken streams, questions asked over an answer, F9 capture, audio modes.
// Spoken questions are real speech (cached text-to-speech) streamed at real-time pace.
const fs = require('node:fs');
const path = require('node:path');
const { loadRuntime, root } = require('../lib/runtime-driver');
const { startFakeGateway } = require('../lib/fake-gateway');
const speech = require('../lib/speech');
const { codingQuestionPng } = require('../lib/images');
const { questions } = require('../fixtures/questions');
const { assert, waitFor, sleep } = require('../lib/harness');

const KEY = 'HQA-fake-audit-key';
const SCREENSHOT_PROMPT = fs.readFileSync(path.join(root, 'src/utils/renderer.js'), 'utf8').match(/const MANUAL_SCREENSHOT_PROMPT = `([\s\S]*?)`;/)[1];

async function run(audit, ctx) {
    const gw = await startFakeGateway();
    gw.state.validKeys.add(KEY + '-2');
    const rt = loadRuntime({ supabaseUrl: gw.url, logFile: ctx.logFile });
    const { observer } = rt;
    // Error reports the owner would get on Telegram, captured instead of sent (see src/utils/errorReports.js).
    const reports = [];
    require(path.join(root, 'src', 'utils', 'errorReports')).configureErrorReports({
        endpoint: 'http://127.0.0.1:9/functions/v1/report-error',
        isEnabled: () => true,
        getSession: () => rt.runtime.getGatewaySessionToken(),
        version: 'audit',
        distribution: 'audit',
        fetchImpl: async (_url, init) => {
            reports.push(JSON.parse(init.body));
            return { ok: true };
        },
    });
    const clip = (id, extra = {}) => {
        const q = questions.find(x => x.id === id);
        const built = speech.buildClip({ ...q, leadMs: 400, tailMs: 2200, ...extra });
        return { ...built, speechEndMs: built.durationMs - (extra.tailMs ?? 2200) };
    };
    const short = clip('short-concept');
    const other = clip('coding-ask');
    const silence = speech.silence(3000);

    const send = channel => data => rt.invoke(channel, { data, mimeType: 'audio/pcm;rate=24000' });
    const speak = (pcm, channel = 'send-audio-content') => speech.streamPcm(pcm, send(channel));
    // Anything said within 6 s of the last question counts as part of it (turnTaking.js TURN_GAP_MS),
    // so separate questions are spaced further apart than that, as on a real call.
    let lastSpeechEnd = 0;
    const NEW_QUESTION_GAP_MS = 6800;
    // Speaks a clip whose transcript the fake returns, and waits for the answer to finish (a saved turn).
    async function ask(c, transcript, { timeoutMs = 25_000, expectAnswer = true } = {}) {
        const wait = lastSpeechEnd + NEW_QUESTION_GAP_MS - Date.now() - 400;
        if (wait > 0) await sleep(wait);
        gw.state.transcripts.push(transcript);
        const mark = observer.mark();
        const started = Date.now();
        await speak(c.pcm);
        lastSpeechEnd = started + c.speechEndMs;
        if (expectAnswer) await waitFor(() => observer.since(mark).turns.length > 0, { timeoutMs, label: `an answer to "${transcript}"` });
        const result = observer.since(mark);
        const firstAnswer = result.answers[0];
        result.answerDelayMs = firstAnswer ? firstAnswer.startedAt - (started + c.speechEndMs) : null;
        return result;
    }
    async function startSession(key = KEY, profile = 'interview', language = 'en-US') {
        rt.newSender();
        return rt.invoke('initialize-gemini', key, '', profile, language);
    }
    const recovers = async label => {
        gw.reset();
        const r = await ask(short, `After ${label}, what is a closure?`);
        assert(r.answers.length === 1 && r.answers[0].text.includes(`After ${label}`), `no answer after ${label}; statuses: ${r.statuses.join(' | ')}`);
    };

    try {
        await audit.check('a valid key starts a session', async () => {
            const r = await startSession();
            assert(r?.success, `initialize failed: ${r?.error}`);
            assert(observer.lastStatus() === 'Listening...', `status is "${observer.lastStatus()}"`);
            assert(gw.calls('session').length === 1, 'gateway session not opened');
        });

        await audit.check('a spoken question gets exactly one answer', async () => {
            const r = await ask(short, 'What is a closure in JavaScript?');
            assert(r.answers.length === 1, `${r.answers.length} answers`);
            assert(r.answers[0].text.includes('closure'), 'answer is not about the question: ' + r.answers[0].text.slice(0, 80));
            await waitFor(() => observer.lastStatus() === 'Listening...', { timeoutMs: 5000, label: 'status back to Listening' });
            audit.metric('answer starts after speaker stops (fake services)', r.answerDelayMs);
            return `answer began ${r.answerDelayMs} ms after the speaker stopped`;
        });

        await audit.check('silence sends nothing to the speech service', async () => {
            const before = gw.calls('transcribe').length;
            const mark = observer.mark();
            await speak(speech.silence(4000));
            await sleep(1500);
            assert(gw.calls('transcribe').length === before, 'silence was sent for transcription');
            assert(observer.since(mark).answers.length === 0, 'silence produced an answer');
        });

        await audit.check('steady background noise alone gives no answer', async () => {
            const noise = speech.addNoise(speech.silence(9000), { type: 'brown', snrDb: -9 });
            const mark = observer.mark();
            gw.state.defaultTranscript = '';
            await speak(noise);
            await sleep(2500);
            const r = observer.since(mark);
            const sent = gw.calls('transcribe').filter(c => c.at >= mark.at).length;
            if (sent) audit.finding(`9 s of steady fan-like noise was sent for transcription ${sent} time(s) (costs speech quota, though nothing was answered)`);
            assert(r.answers.length === 0, 'noise produced an answer');
            return `${sent} transcription request(s)`;
        });

        for (const [mode, label, expectStatus] of [
            ['busy', 'speech service busy (429)', /busy/i],
            ['fail', 'speech service failing (502)', /could not transcribe/i],
        ]) {
            await audit.check(`${label}: the user is told, and the next question is answered`, async () => {
                gw.state.transcribe = mode;
                const started = Date.now();
                await ask(short, 'lost', { expectAnswer: false });
                await sleep(1500);
                const shown = observer.statuses.filter(s => s.at >= started).map(s => s.text);
                assert(shown.some(s => expectStatus.test(s)), `no warning shown; statuses: ${shown.join(' | ')}`);
                await recovers(label);
            });
        }

        await audit.check(
            'speech service never answers: gives up in time and the next question is answered',
            async () => {
                gw.state.transcribe = 'hang';
                const started = Date.now();
                await ask(short, 'lost', { expectAnswer: false });
                await waitFor(() => observer.statuses.some(s => s.at > started && /could not transcribe|busy/i.test(s.text)), {
                    timeoutMs: 20_000,
                    label: 'a timeout warning',
                });
                await recovers('a speech timeout');
            },
            { timeoutMs: 70_000 }
        );

        await audit.check('an empty transcript is ignored and listening continues', async () => {
            gw.state.transcribe = 'empty';
            const r = await ask(short, 'unused', { expectAnswer: false });
            await sleep(2000);
            assert(r.answers.length === 0, 'answered an empty transcript');
            assert(!/processing/i.test(observer.lastStatus()), `stuck on "${observer.lastStatus()}"`);
            await recovers('an empty transcript');
        });

        for (const [mode, label] of [
            ['busy', 'answer service busy (429)'],
            ['fail', 'answer service failing (502)'],
        ]) {
            await audit.check(`${label}: the user is told, and the next question is answered`, async () => {
                gw.state.chat = mode;
                const r = await ask(short, 'Will this fail?', { expectAnswer: false });
                await waitFor(() => r.statuses.length || observer.lastStatus(), { timeoutMs: 1000 });
                await sleep(2500);
                const shown = observer.statuses.slice(-4).map(s => s.text);
                assert(shown.some(s => /busy|unavailable|failed|error|try again/i.test(s)), `no error shown; statuses: ${shown.join(' | ')}`);
                await recovers(label);
            });
        }

        await audit.check(
            'answer service never responds: times out and the next question is answered',
            async () => {
                gw.state.chat = 'hang';
                const started = Date.now();
                await ask(short, 'Will this hang?', { expectAnswer: false });
                await waitFor(() => observer.statuses.some(s => s.at > started && /error|timed out|abort|unavailable/i.test(s.text)), {
                    timeoutMs: 25_000,
                    label: 'a timeout message',
                });
                await recovers('an answer timeout');
            },
            { timeoutMs: 80_000 }
        );

        await audit.check(
            'first answer hangs, speaker keeps talking: the question gets its own answer, the previous one is kept',
            async () => {
                gw.reset();
                const before = await ask(short, 'What is a closure?');
                const previous = observer.answers.at(-1);
                const previousText = previous.text;
                assert(before.answers.length === 1, 'setup: no answer to the first question');
                gw.state.chat = 'hang';
                const mark = observer.mark();
                await ask(short, 'Tell me about a time you disagreed.', { expectAnswer: false });
                // The rest of the same question, inside the follow-up window.
                gw.state.transcripts.push('How did you handle it?');
                await speak(other.pcm);
                await sleep(1500);
                gw.reset(); // the retry after the timeout succeeds
                await waitFor(() => observer.since(mark).answers.length > 0, { timeoutMs: 30_000, label: 'an answer for the new question' });
                assert(previous.text === previousText, `the previous answer was overwritten with: "${previous.text.slice(0, 80)}"`);
                await recovers('a hung answer with a follow-up');
            },
            { timeoutMs: 90_000 }
        );

        await audit.check(
            'answer stream stalls halfway: the session recovers',
            async () => {
                gw.state.chat = 'stall';
                const started = Date.now();
                await ask(short, 'Will this stall?', { expectAnswer: false });
                await sleep(1000);
                gw.reset();
                // A new question while the stalled answer holds the line.
                gw.state.transcripts.push('Second question after the stall?');
                await speak(other.pcm);
                await waitFor(() => observer.turns.some(t => t.at > started && /after the stall/.test(t.transcription)), {
                    timeoutMs: 40_000,
                    label: 'the next question to be answered after a stalled answer stream',
                });
                return `recovered in ${Math.round((Date.now() - started) / 1000)} s`;
            },
            { timeoutMs: 90_000 }
        );

        await audit.check('malformed stream lines are skipped', async () => {
            gw.state.chat = 'garbage';
            const r = await ask(short, 'Garbage stream?');
            assert(r.answers.at(-1)?.text.includes('Recovered after a bad line'), 'answer after bad line missing');
            gw.reset();
        });

        await audit.check('a very long answer (about 60 KB) is shown and the session continues', async () => {
            gw.state.chat = 'huge';
            const r = await ask(short, 'Huge answer?', { timeoutMs: 30_000 });
            assert(r.answers.at(-1).text.length > 30_000, `answer only ${r.answers.at(-1).text.length} chars`);
            await recovers('a huge answer');
        });

        await audit.check(
            'a question asked while an answer is still coming is answered next',
            async () => {
                gw.state.chat = 'slow';
                gw.state.slowMs = 6000;
                const mark = observer.mark();
                gw.state.transcripts.push('First slow question?', 'Second question while busy?');
                await speak(short.pcm);
                await sleep(1500);
                gw.state.chat = 'ok';
                await speak(other.pcm);
                await waitFor(() => observer.since(mark).turns.length >= 2, { timeoutMs: 30_000, label: 'both questions answered' });
                const turns = observer.since(mark).turns.map(t => t.transcription);
                assert(turns.some(t => /Second question/.test(t)), 'second question lost: ' + turns.join(' | '));
                gw.reset();
            },
            { timeoutMs: 60_000 }
        );

        await audit.check('a typed question gets an answer', async () => {
            const mark = observer.mark();
            const r = await rt.invoke('send-text-message', 'Explain the CAP theorem in two lines', 'interview');
            assert(r.success, r.error);
            await waitFor(() => observer.since(mark).turns.length, { timeoutMs: 15_000, label: 'typed answer' });
            assert(/CAP theorem/.test(observer.since(mark).answers.at(-1).text), 'answer does not match the typed question');
        });

        await audit.check('a question typed while an answer is still coming is answered next, not dropped', async () => {
            gw.state.chat = 'slow';
            gw.state.slowMs = 3000;
            const mark = observer.mark();
            const first = await rt.invoke('send-text-message', 'First typed question about queues', 'interview');
            assert(first.success, first.error);
            await sleep(500);
            gw.state.chat = 'ok';
            const second = await rt.invoke('send-text-message', 'Second typed question about stacks', 'interview');
            assert(second.success, second.error);
            await waitFor(() => observer.since(mark).turns.length >= 2, { timeoutMs: 20_000, label: 'both typed questions answered' });
            const answered = observer.since(mark).turns.map(t => t.transcription).join(' | ');
            assert(/stacks/.test(answered), 'the second typed question was dropped: ' + answered);
            gw.reset();
        });

        await audit.check('bad typed input is refused without breaking anything', async () => {
            const empty = await rt.invoke('send-text-message', '   ', 'interview');
            assert(empty.success === false, 'empty text accepted');
            let threw = false;
            try {
                await rt.invoke('send-text-message', 'x'.repeat(40_000), 'interview');
            } catch {
                threw = true;
            }
            const huge = threw ? { success: false } : { success: true };
            assert(huge.success === false, '40,000-character message accepted');
        });

        const png = (await codingQuestionPng()).toString('base64');
        await audit.check('a screenshot gets an answer', async () => {
            const mark = observer.mark();
            const r = await rt.invoke('send-image-content', { data: png, prompt: SCREENSHOT_PROMPT });
            assert(r?.success, `screenshot failed: ${r?.error}`);
            await waitFor(() => observer.since(mark).answers.length, { timeoutMs: 15_000, label: 'screenshot answer' });
            assert(gw.state.chatLog.some(c => c.at >= mark.at && c.hasImage), 'the image was not sent to the answer service');
        });

        await audit.check('bad screenshots are refused with a clear error', async () => {
            const tiny = await rt.invoke('send-image-content', { data: Buffer.alloc(200).toString('base64') });
            assert(tiny.success === false && /size/i.test(tiny.error), 'tiny image: ' + JSON.stringify(tiny));
            const many = await rt.invoke('send-image-content', { images: [png, png, png, png] });
            assert(many.success === false, 'four images accepted');
            const none = await rt.invoke('send-image-content', { images: ['', '  '] });
            assert(none.success === false, 'empty images accepted');
        });

        await audit.check(
            'F9 capture: everything said until the second press is one question',
            async () => {
                const mark = observer.mark();
                gw.state.transcripts.push('So we have a payments service in Go.', 'How would you make it idempotent?');
                const first = rt.runtime.toggleQuestionCapture();
                assert(first.capturing, 'capture did not start');
                await speak(short.pcm);
                await speak(silence);
                await speak(other.pcm);
                await sleep(1500);
                const answersWhileCapturing = observer.since(mark).answers.length;
                const second = rt.runtime.toggleQuestionCapture();
                assert(!second.capturing, 'capture did not stop');
                await waitFor(() => observer.since(mark).turns.length, { timeoutMs: 20_000, label: 'the captured question to be answered' });
                const r = observer.since(mark);
                assert(answersWhileCapturing === 0, `answered ${answersWhileCapturing} time(s) while still capturing`);
                assert(r.answers.length === 1, `${r.answers.length} answers for one captured question`);
                assert(/payments service/.test(r.turns[0].transcription) && /idempotent/.test(r.turns[0].transcription), 'capture lost part of the question: ' + r.turns[0].transcription);
            },
            { timeoutMs: 60_000 }
        );

        await audit.check('F9 pressed with nothing said says so and keeps listening', async () => {
            const mark = observer.mark();
            rt.runtime.toggleQuestionCapture();
            await sleep(800);
            rt.runtime.toggleQuestionCapture();
            await sleep(2500);
            const r = observer.since(mark);
            assert(r.answers.length === 0, 'answered nothing');
            assert(!/processing|capturing/i.test(observer.lastStatus()), `stuck on "${observer.lastStatus()}"`);
            return observer.lastStatus();
        });

        await audit.check('ending the session stops listening; audio after it is refused', async () => {
            const r = await rt.invoke('close-session');
            assert(r.success, r.error);
            const after = await rt.invoke('send-audio-content', { data: short.pcm.subarray(0, 4800).toString('base64'), mimeType: 'audio/pcm' });
            assert(after.success === false, 'audio accepted after the session ended');
            await sleep(300);
            assert(gw.calls('close').length >= 1, 'gateway session was not closed');
        });

        for (const [mode, channel, label] of [
            ['both', 'both', 'speaker + microphone mode answers the other person'],
            ['mic_only', 'send-mic-audio-content', 'microphone-only mode answers'],
        ]) {
            await audit.check(label, async () => {
                rt.storage.updatePreference('audioMode', mode);
                const start = await startSession(KEY + '-2');
                assert(start.success, start.error);
                gw.state.transcripts.push(`Question in ${mode} mode?`);
                const mark = observer.mark();
                if (channel === 'both') {
                    // Speaker carries the question; the microphone is quiet room noise at the same pace.
                    const mic = speech.addNoise(speech.silence(short.durationMs), { type: 'white', snrDb: 30 });
                    let i = 0;
                    const bytes = 4800;
                    await speech.streamPcm(short.pcm, async data => {
                        await rt.invoke('send-mic-audio-content', { data: mic.subarray(i, i + bytes).toString('base64'), mimeType: 'audio/pcm' });
                        i += bytes;
                        await rt.invoke('send-audio-content', { data, mimeType: 'audio/pcm' });
                    });
                } else await speak(short.pcm, channel);
                await waitFor(() => observer.since(mark).turns.length, { timeoutMs: 20_000, label: `an answer in ${mode} mode` });
                await rt.invoke('close-session');
            });
        }
        rt.storage.updatePreference('audioMode', 'speaker_only');

        await audit.check('a wrong key is refused with a clear message', async () => {
            const r = await startSession('HQA-not-a-real-key');
            assert(r.success === false, 'wrong key accepted');
            assert(/invalid|expired/i.test(observer.lastStatus() + ' ' + r.error), `message: ${r.error}`);
        });

        await audit.check(
            'endurance: 20 questions in a row without slowing down or leaking memory',
            async () => {
                const start = await startSession(KEY + '-2');
                assert(start.success, start.error);
                const quick = speech.buildClip({ ...questions.find(q => q.id === 'short-concept'), leadMs: 200, tailMs: 1800 });
                quick.speechEndMs = quick.durationMs - 1800;
                global.gc?.();
                const heapStart = process.memoryUsage().heapUsed;
                const delays = [];
                for (let i = 1; i <= 20; i++) {
                    const r = await ask(quick, `Endurance question number ${i}?`);
                    assert(r.answers.length === 1, `question ${i}: ${r.answers.length} answers`);
                    delays.push(r.answerDelayMs);
                }
                global.gc?.();
                const growthMb = (process.memoryUsage().heapUsed - heapStart) / 1048576;
                const avg = a => Math.round(a.reduce((s, x) => s + x, 0) / a.length);
                audit.metric('endurance first 5 answer delay', avg(delays.slice(0, 5)));
                audit.metric('endurance last 5 answer delay', avg(delays.slice(-5)));
                audit.metric('endurance heap growth', Math.round(growthMb * 10) / 10, 'MB');
                assert(avg(delays.slice(-5)) < avg(delays.slice(0, 5)) + 1500, `answers slowed down: ${delays.join(', ')} ms`);
                assert(growthMb < 60, `heap grew ${growthMb.toFixed(1)} MB over 20 questions`);
                await rt.invoke('close-session');
                return `delays ${avg(delays.slice(0, 5))} -> ${avg(delays.slice(-5))} ms, heap +${growthMb.toFixed(1)} MB`;
            },
            { timeoutMs: 300_000 }
        );

        await audit.check('gateway unreachable at start: clear message, no crash', async () => {
            await rt.invoke('close-session');
            await gw.close();
            const r = await startSession(KEY + '-2');
            assert(r.success === false, 'started without a gateway');
            return r.error;
        });

        await audit.check('every failure the user saw reached the owner, with no transcript or key in it', () => {
            const codes = [...new Set(reports.map(r => r.code))];
            const missing = ['speech_busy', 'speech_failed', 'answer_stalled', 'session_start_failed'].filter(code => !codes.includes(code));
            assert(!missing.length, `not reported: ${missing.join(', ')} (reported: ${codes.join(', ')})`);
            const text = JSON.stringify(reports);
            // The session token travels in its own field (the server hashes it); it must never appear in a message.
            const leaks = ['closure', 'After ', KEY].filter(s => text.includes(s));
            if (reports.some(r => `${r.message || ''}${r.stack || ''}`.includes('HGW-'))) leaks.push('a session token');
            assert(!leaks.length, `report contains ${leaks.join(', ')}`);
            assert(reports.every(r => r.source === 'desktop' && r.appVersion === 'audit' && r.title), 'a report is missing its source, version or title');
            return `${reports.length} reports: ${codes.join(', ')}`;
        });

        await audit.check('no programming errors in the app log', () => {
            const bad = rt.appLog.lines.filter(l => /TypeError|ReferenceError|RangeError|SyntaxError|is not a function|Cannot read prop/i.test(l.text));
            assert(!bad.length, bad.slice(0, 5).map(l => l.text.slice(0, 300)).join('\n'));
            return `${rt.appLog.lines.length} log lines checked`;
        });
    } finally {
        await gw.close().catch(() => {});
        rt.cleanup();
    }
}

module.exports = { run };
