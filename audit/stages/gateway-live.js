// Stage 4: the live managed-runtime gateway with the QA key: keys, sessions, abuse guards,
// speech in several accents, noise and languages, answers, screenshots, parallel load.
// Uses about one session credit, ~30 transcriptions and ~6 answers.
const path = require('node:path');
const crypto = require('node:crypto');
const speech = require('../lib/speech');
const { codingQuestionPng } = require('../lib/images');
const { questions, languages } = require('../fixtures/questions');
const { assert } = require('../lib/harness');
const { speechLanguage } = require('../../src/utils/speechStt');

// Live speech draws on the same daily allowance customers use (Groq, then Cloudflare's free
// Neurons), so a normal run tries a few clips. --full-speech runs every accent, noise and language.
const FULL = process.env.HINTIO_AUDIT_FULL_SPEECH === '1';

const root = path.resolve(__dirname, '..', '..');
const config = require(path.join(root, 'src', 'utils', 'supabaseConfig'));
const URL_ = config.url.replace(/\/$/, '') + '/functions/v1/managed-runtime';
const REPORT_URL = config.url.replace(/\/$/, '') + '/functions/v1/report-error';
// The deliberate refusals below are stored as audit traffic, not sent to the owner's Telegram.
const AUDIT_HEADERS = { 'X-Hintio-Audit': '1' };

async function call(credential, payload, timeoutMs = 60_000) {
    const started = performance.now();
    const response = await fetch(URL_, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + credential, apikey: config.anonKey, 'Content-Type': 'application/json', ...AUDIT_HEADERS },
        body: typeof payload === 'string' ? payload : JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let json = null;
    try {
        json = JSON.parse(text);
    } catch {}
    return { status: response.status, text, json, ms: Math.round(performance.now() - started) };
}

const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const p95 = a => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * 0.95))];

async function run(audit, ctx) {
    const key = ctx.qaKey;
    let session = '';
    const wavOf = id => {
        const q = questions.find(x => x.id === id);
        return speech.toWav16k(speech.buildClip({ ...q, leadMs: 300, tailMs: 400 }).pcm).toString('base64');
    };
    const transcribe = (audio, language = 'en-US', mimeType = 'audio/wav') => call(session, { operation: 'transcribe', audio, mimeType, language });

    await audit.check('key status: valid, and no provider secret in the reply', async () => {
        const r = await call(key, { operation: 'status' });
        assert(r.status === 200, `status ${r.status}: ${r.text.slice(0, 200)}`);
        assert(!/sk-|gsk_|groqApiKey|openaiApiKeys|cfut_|CLOUDFLARE/i.test(r.text), 'a provider secret is in the status reply');
        const d = r.json.data;
        audit.metric('QA key sessions remaining', d.interviewsRemaining ?? '?', '');
        if (Number(d.interviewsRemaining) < 30) audit.finding(`QA key has ${d.interviewsRemaining} sessions left; create a new one (audit/README.md)`);
        return `${d.interviewsRemaining} sessions left, model ${d.openaiModel}`;
    });

    await audit.check('opening a session is idempotent per request id', async () => {
        const requestId = crypto.randomUUID();
        const first = await call(key, { operation: 'session', requestId });
        assert(first.status === 200, `session ${first.status}: ${first.text.slice(0, 200)}`);
        session = first.json.data.gatewayToken;
        assert(/^HGW-[a-f0-9]{64}$/.test(session), 'bad session token format');
        const retry = await call(key, { operation: 'session', requestId });
        assert(retry.json?.data?.gatewayToken === session, 'a retried start opened a second session (double charge)');
        audit.metric('session open', first.ms);
        return `${first.ms} ms`;
    });

    const refusals = [
        ['wrong key', () => call('HQA-' + 'f'.repeat(48), { operation: 'status' }), 403],
        ['malformed key', () => call('not a key!', { operation: 'status' }), 401],
        ['no session token', () => call(key, { operation: 'chat', messages: [{ role: 'user', content: 'hi' }] }), 401],
        ['forged session token', () => call('HGW-' + '0'.repeat(64), { operation: 'chat', messages: [{ role: 'user', content: 'hi' }] }), 403],
        ['unknown operation', () => call(session, { operation: 'shell' }), 400],
        ['broken JSON', () => call(session, '{"operation":'), 400],
        ['remote image URL (server-side request forgery)', () => call(session, { operation: 'chat', messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'http://169.254.169.254/latest' } }] }] }), 400],
        ['too many messages', () => call(session, { operation: 'chat', messages: Array.from({ length: 30 }, () => ({ role: 'user', content: 'x' })) }), 400],
        ['output limit above 2000 tokens', () => call(session, { operation: 'chat', maxTokens: 50_000, messages: [{ role: 'user', content: 'x' }] }), 400],
        ['oversized audio (over the 2.8 MB cap)', () => transcribe('A'.repeat(2_900_000)), 400],
        ['bad language code', () => transcribe(wavOf('short-concept'), 'english please'), 400],
        ['unsupported audio type', () => transcribe(wavOf('short-concept'), 'en-US', 'video/mp4'), 400],
    ];
    await audit.check('bad and hostile requests are refused with the right status', async () => {
        const wrong = [];
        for (const [name, send, expected] of refusals) {
            const r = await send().catch(e => ({ status: 'error ' + e.message }));
            const ok = r.status === expected;
            if (!ok) wrong.push(`${name}: got ${r.status}, expected ${expected} (${String(r.text || '').slice(0, 100)})`);
            if (r.text && /sk-|gsk_|api\.openai|groq\.com|stack|at \w+ \(/i.test(r.text)) wrong.push(`${name}: reply leaks internals: ${r.text.slice(0, 120)}`);
        }
        assert(!wrong.length, wrong.join('\n'));
        return `${refusals.length} refusals`;
    });

    await audit.check('the wrong-key reply is one the app explains correctly', async () => {
        const r = await call('HQA-' + 'e'.repeat(48), { operation: 'status' });
        const shown = require(path.join(root, 'audit', 'lib', 'window-messages')).accessTokenMessage(r.json?.error);
        assert(!/usage limit/i.test(shown), `a mistyped key would show "${shown}"`);
        return `gateway: "${r.json?.error}" -> app: "${shown}"`;
    });

    const latencies = [];
    for (const q of questions.filter(x => x.answers > 0 && (FULL || x.lean))) {
        await audit.check(`speech: ${q.id} (${q.voice}${q.noise ? `, ${q.noise.type} noise ${q.noise.snrDb} dB` : ''})`, async () => {
            const r = await transcribe(wavOf(q.id));
            assert(r.status === 200, `transcribe ${r.status}: ${r.text.slice(0, 200)}`);
            latencies.push(r.ms);
            const recall = speech.wordRecall(r.text, q.expect);
            // Noise and quiet voices test the speech model, not the app: a miss there is a note.
            if (q.noise?.type === 'babble' && recall < 0.5) {
                audit.finding(`${q.id}: with a background talker, the transcript was "${r.text.trim().slice(0, 80)}" (the question was lost)`);
                return 'background talker transcribed instead';
            }
            const floor = q.noise || q.volume ? 0.5 : 0.75;
            assert(recall >= floor, `heard "${r.text.trim()}" (${Math.round(recall * 100)}% of key words)`);
            return `${r.ms} ms, ${Math.round(recall * 100)}%: "${r.text.trim().slice(0, 90)}"`;
        });
    }
    if (latencies.length) {
        audit.metric('transcription median', median(latencies));
        audit.metric('transcription p95', p95(latencies));
    }

    if (FULL) await audit.check('noise with no speech does not come back as words', async () => {
        const q = questions.find(x => x.id === 'noise-only');
        const r = await transcribe(speech.toWav16k(speech.buildClip(q).pcm).toString('base64'));
        assert(r.status === 200, `transcribe ${r.status}`);
        const words = r.text.trim();
        if (words) audit.finding(`pure background noise transcribed as "${words.slice(0, 80)}" (the app's own silence detection normally keeps this from being sent)`);
        return words ? `"${words.slice(0, 60)}"` : 'empty';
    });

    for (const lang of languages.filter(l => FULL || l.lean)) {
        await audit.check(`language ${lang.code}: speech in that language is transcribed, in its own script`, async () => {
            const wav = speech.toWav16k(speech.buildClip({ voice: lang.voice, parts: [lang.text], leadMs: 300, tailMs: 400 }).pcm).toString('base64');
            // The code the app sends (src/utils/speechStt.js), not the raw Settings value.
            const r = await transcribe(wav, speechLanguage(lang.code));
            assert(r.status === 200, `transcribe ${r.status}: ${r.json?.error || r.text.slice(0, 120)}`);
            assert(r.text.trim().length > 1, 'empty transcript');
            if (!lang.script.test(r.text)) {
                const wrong = `came back in the wrong script: "${r.text.trim().slice(0, 60)}"`;
                if (!lang.known) throw new Error(wrong);
                audit.finding(`known issue, ${lang.code}: ${lang.known} (${wrong})`);
                return 'known issue: ' + wrong;
            }
            if (lang.expect) assert(speech.wordRecall(r.text, lang.expect) > 0, `heard "${r.text.trim()}"`);
            return `${r.ms} ms: "${r.text.trim().slice(0, 60)}"`;
        });
    }

    await audit.check('a streamed live answer starts quickly and finishes', async () => {
        const started = performance.now();
        const response = await fetch(URL_, {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + session, apikey: config.anonKey, 'Content-Type': 'application/json', ...AUDIT_HEADERS },
            body: JSON.stringify({
                operation: 'chat',
                stream: true,
                live: true,
                maxTokens: 400,
                messages: [
                    { role: 'system', content: 'Answer interview questions in three short spoken bullet points.' },
                    { role: 'user', content: 'Why would you choose Kafka over RabbitMQ for an event pipeline?' },
                ],
            }),
        });
        if (response.status !== 200) throw new Error(`chat ${response.status}: ${(await response.text()).slice(0, 200)}`);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let firstToken = 0;
        let text = '';
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = decoder.decode(value, { stream: true });
            for (const m of chunk.matchAll(/"content":"((?:[^"\\]|\\.)*)"/g)) {
                if (!firstToken) firstToken = performance.now();
                text += JSON.parse(`"${m[1]}"`);
            }
        }
        const ttft = Math.round(firstToken - started);
        audit.metric('live answer first words', ttft);
        audit.metric('live answer complete', Math.round(performance.now() - started));
        assert(/kafka/i.test(text), 'answer is off topic: ' + text.slice(0, 120));
        if (ttft > 3000) audit.finding(`live answers take ${ttft} ms to start (target under 3000)`);
        return `first words ${ttft} ms, ${text.length} chars`;
    });

    await audit.check('a screenshot of a coding problem gets a code answer', async () => {
        const png = (await codingQuestionPng()).toString('base64');
        const r = await call(
            session,
            {
                operation: 'chat',
                deeper: true,
                maxTokens: 1500,
                messages: [
                    {
                        role: 'user',
                        content: [
                            { type: 'text', text: 'Solve the coding problem in this screenshot. Give Python code.' },
                            { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } },
                        ],
                    },
                ],
            },
            120_000
        );
        assert(r.status === 200, `vision ${r.status}: ${r.text.slice(0, 200)}`);
        const answer = r.json?.choices?.[0]?.message?.content || '';
        assert(/def two_sum|two_sum\(|enumerate\(/.test(answer), 'no code for the screenshot problem: ' + answer.slice(0, 160));
        audit.metric('screenshot answer', r.ms);
        return `${r.ms} ms`;
    });

    await audit.check('several pieces of speech at once are all transcribed', async () => {
        const audio = wavOf('short-concept');
        const results = await Promise.all(Array.from({ length: FULL ? 5 : 3 }, () => transcribe(audio)));
        const bad = results.filter(r => r.status !== 200 || !/closure/i.test(r.text));
        assert(!bad.length, bad.map(r => `${r.status}: ${r.text.slice(0, 80)}`).join('\n'));
        return `slowest ${Math.max(...results.map(r => r.ms))} ms`;
    });

    await audit.check('after closing, the session token stops working', async () => {
        const r = await call(session, { operation: 'close' });
        assert(r.status === 200, `close ${r.status}`);
        const after = await transcribe(wavOf('short-concept'));
        assert([401, 403].includes(after.status), `a closed session still transcribes (${after.status})`);
    });

    // Error reports: the path every app and website error takes to the owner's Telegram.
    const report = (body, headers = {}) =>
        fetch(REPORT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(20_000),
        });
    await audit.check('error reports: an app report is accepted and stored (as a test, so no Telegram message)', async () => {
        const started = performance.now();
        const r = await report({
            source: 'desktop',
            code: 'audit_report_check',
            title: 'Audit check of the error report path',
            message: 'If this reached Telegram, test reports are not being held back',
            appVersion: require(path.join(root, 'package.json')).version,
            test: true,
        });
        const text = await r.text();
        assert(r.status === 202, `report-error answered ${r.status}: ${text.slice(0, 200)}`);
        assert(JSON.parse(text).ok === true, 'no ok in the answer');
        const ms = Math.round(performance.now() - started);
        audit.metric('error report stored', ms);
        if (ms > 3000) audit.finding(`Storing an error report took ${ms} ms (alerts should go out within a second or two)`);
        return `${ms} ms`;
    });
    await audit.check('error reports: other websites and malformed reports are refused', async () => {
        const foreign = await report({ source: 'web', code: 'x', title: 'x', test: true }, { Origin: 'https://evil.example' });
        const wrongSource = await report({ source: 'web', code: 'x', title: 'x', test: true });
        const badCode = await report({ source: 'desktop', code: 'Has Spaces!', title: 'x', test: true });
        const got = [foreign.status, wrongSource.status, badCode.status];
        assert(got.join() === '403,400,400', `expected 403,400,400, got ${got.join()}`);
    });
}

module.exports = { run };
