import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';

type Speech = typeof import('../supabase/functions/_shared/speech.ts');
type Service = 'turbo' | 'v3' | 'nova-3' | 'whisper';
type Reply = { status?: number; retryAfter?: string; body?: string; ms?: number; hang?: boolean };
type Replies = Partial<Record<Service, Reply>>;

const KEY = 'gsk_FAKEKEYFORTESTS1234';
const TOKEN = 'fake-cloudflare-token';
const ACCOUNT = 'a'.repeat(32);
const SPOKEN = 'the words the person said';
const answers: Record<Service, string> = {
    turbo: SPOKEN,
    v3: SPOKEN,
    'nova-3': JSON.stringify({ result: { results: { channels: [{ alternatives: [{ transcript: ` ${SPOKEN} ` }] }] } } }),
    whisper: JSON.stringify({ result: { text: SPOKEN } }),
};

let instances = 0;
// A fresh copy of the module, as a new gateway instance would have, so no pause carries over.
const newInstance = async () => (await import(`../supabase/functions/_shared/speech.ts?instance=${++instances}`)) as Speech;

// The providers, the clock and the gateway's settings. Time moves only when a provider takes time to
// answer or a test calls wait(); nothing here reaches the network.
async function gateway(t: TestContext, replies: Replies = {}, settings: Record<string, string> = {}) {
    let now = Date.parse('2027-01-01T00:00:00Z');
    let calls: Array<{ service: Service; url: string; init: RequestInit; timeoutMs: number; cancelled: boolean }> = [];
    const alerts: Array<{ severity: string; code: string; title: string; detail?: string }> = [];
    const logs: string[] = [];
    const limits = new WeakMap<AbortSignal, number>();

    t.mock.method(Date, 'now', () => now);
    t.mock.method(AbortSignal, 'timeout', (ms: number) => {
        const { signal } = new AbortController();
        limits.set(signal, ms);
        return signal;
    });
    for (const level of ['log', 'warn'] as const) t.mock.method(console, level, (...line: unknown[]) => void logs.push(line.join(' ')));
    const env: Record<string, string> = { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_AI_TOKEN: TOKEN, ...settings };
    const g = globalThis as unknown as { Deno?: unknown };
    g.Deno = { env: { get: (name: string) => env[name] } };
    t.after(() => void delete g.Deno);

    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        const model = init.body instanceof FormData ? init.body.get('model') : null;
        const service: Service = model === 'whisper-large-v3-turbo' ? 'turbo' : model === 'whisper-large-v3' ? 'v3' : url.includes('/nova-3') ? 'nova-3' : 'whisper';
        const call = { service, url, init, timeoutMs: limits.get(init.signal!)!, cancelled: false };
        calls.push(call);
        const { status = 200, retryAfter, body, ms = 200, hang } = replies[service] ?? {};
        if (hang || ms >= call.timeoutMs) {
            now += call.timeoutMs;
            throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        }
        now += ms;
        const text = body ?? (status === 200 ? answers[service] : JSON.stringify({ error: { type: 'refused', message: 'no' } }));
        const stream = new ReadableStream<Uint8Array>(
            {
                pull(controller) {
                    controller.enqueue(new TextEncoder().encode(text));
                    controller.close();
                },
                cancel() {
                    call.cancelled = true;
                },
            },
            { highWaterMark: 0 }
        );
        return new Response(stream, { status, headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter } });
    });

    let speech = await newInstance();
    return {
        replies,
        alerts,
        logs,
        codes: () => alerts.map(a => a.code),
        wait: (seconds: number) => void (now += seconds * 1000),
        restart: async () => void (speech = await newInstance()),
        // Sends one piece the way the gateway does.
        async say({ seconds = 3, mimeType = 'audio/wav', language = 'en-IN' } = {}) {
            calls = [];
            const started = now;
            const audio = new Uint8Array(44 + seconds * 32_000).fill(7);
            const response = await speech.transcribe(KEY, audio, Buffer.from(audio).toString('base64'), mimeType, language, (severity, code, title, detail) =>
                void alerts.push({ severity, code, title, detail })
            );
            return { status: response.status, text: response.ok ? await response.text() : null, order: calls.map(c => c.service), calls, tookMs: now - started };
        },
    };
}

test('Groq answers first, with the request it has always been sent', async t => {
    const gw = await gateway(t);
    const { status, text, order, calls } = await gw.say();
    assert.deepEqual([status, text, order], [200, SPOKEN, ['turbo']]);
    const { url, init } = calls[0];
    assert.equal(url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.deepEqual(init.headers, { Authorization: 'Bearer ' + KEY });
    const form = init.body as FormData;
    const file = form.get('file') as File;
    assert.deepEqual([file.name, file.type, file.size], ['audio.wav', 'audio/wav', 96_044]);
    assert.deepEqual([form.get('model'), form.get('language'), form.get('response_format')], ['whisper-large-v3-turbo', 'en', 'text']);
    assert.deepEqual(gw.alerts, []);
});

test('a rejected key or a Groq error goes to Cloudflare Nova-3 and does not pause Groq', async t => {
    for (const [status, severity, code] of [[401, 'critical', 'groq_key_rejected'], [403, 'critical', 'groq_key_rejected'], [500, 'error', 'groq_500']] as const) {
        const gw = await gateway(t, { turbo: { status } });
        const { text, order, calls } = await gw.say();
        assert.deepEqual([text, order], [SPOKEN, ['turbo', 'nova-3']]);
        assert.equal(calls[1].url, `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/run/@cf/deepgram/nova-3?smart_format=true&language=en`);
        assert.deepEqual(calls[1].init.headers, { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'audio/wav' });
        assert.deepEqual(gw.alerts.map(a => [a.severity, a.code]), [[severity, code]]);
        assert.deepEqual((await gw.say()).order, ['turbo', 'nova-3']);
        t.mock.restoreAll();
    }
});

test('after both Groq models answer 429 speech skips Groq for as long as it asks, up to 15 minutes', async t => {
    for (const [retryAfter, pause] of [['864', 864], ['999999', 900], ['6', 6], [undefined, 20], ['soon', 20], ['0', 20], ['-5', 20]] as const) {
        const gw = await gateway(t, { turbo: { status: 429, retryAfter, ms: 0 }, v3: { status: 429, retryAfter, ms: 0 }, 'nova-3': { ms: 0 } });
        assert.deepEqual((await gw.say()).order, ['turbo', 'v3', 'nova-3'], `retry-after ${retryAfter}`);
        gw.wait(pause - 0.001);
        assert.deepEqual((await gw.say()).order, ['nova-3'], `still paused, retry-after ${retryAfter}`);
        gw.wait(0.001);
        assert.deepEqual((await gw.say()).order, ['turbo', 'v3', 'nova-3'], `pause over, retry-after ${retryAfter}`);
        assert.deepEqual(gw.codes(), ['groq_rate_limited', 'groq_v3_rate_limited', 'groq_rate_limited', 'groq_v3_rate_limited']);
        t.mock.restoreAll();
    }
});

test('when turbo is rate limited the larger Groq model answers and Cloudflare is not asked', async t => {
    const gw = await gateway(t, { turbo: { status: 429, retryAfter: '864' } });
    const { text, order, calls } = await gw.say();
    assert.deepEqual([text, order], [SPOKEN, ['turbo', 'v3']]);
    assert.ok(calls[0].cancelled, 'the refused answer is let go');
    assert.equal(calls[1].url, calls[0].url);
    assert.equal(((calls[1].init.body as FormData).get('file') as File).size, 96_044);
    assert.deepEqual(gw.alerts.map(a => [a.severity, a.code]), [['warning', 'groq_rate_limited']]);
    assert.ok(gw.logs.includes('[speech] served by groq whisper-large-v3'));
    assert.deepEqual((await gw.say()).order, ['v3'], 'turbo is paused, v3 is not');
});

test('each Groq model has its own pause', async t => {
    const gw = await gateway(t, { turbo: { status: 429, retryAfter: '6' }, v3: { status: 429, retryAfter: '864' } });
    await gw.say();
    gw.wait(7);
    assert.deepEqual((await gw.say()).order, ['turbo', 'nova-3'], 'only v3 is still paused');
    Object.assign(gw.replies, { turbo: { status: 429, retryAfter: '864' }, v3: { status: 429, retryAfter: '6' } });
    await gw.restart();
    await gw.say();
    gw.wait(7);
    assert.deepEqual((await gw.say()).order, ['v3', 'nova-3'], 'only turbo is still paused');
});

test('a project that does not allow the larger model gets its own warning, not the rejected key alert', async t => {
    const gw = await gateway(t, { turbo: { status: 429, retryAfter: '6' }, v3: { status: 403 } });
    const { text, order } = await gw.say();
    assert.deepEqual([text, order], [SPOKEN, ['turbo', 'v3', 'nova-3']]);
    assert.deepEqual(gw.alerts.map(a => [a.severity, a.code]), [['warning', 'groq_rate_limited'], ['warning', 'groq_v3_not_allowed']]);
    gw.wait(890);
    assert.deepEqual((await gw.say()).order, ['turbo', 'nova-3'], 'v3 is left alone for 15 minutes');
    gw.wait(10);
    assert.deepEqual((await gw.say()).order, ['turbo', 'v3', 'nova-3']);
});

test('when the larger model fails or hangs Cloudflare still answers in time', async t => {
    for (const [v3, code] of [[{ status: 500 }, 'groq_v3_500'], [{ status: 401 }, 'groq_key_rejected'], [{ hang: true }, 'groq_v3_unreachable']] as const) {
        const gw = await gateway(t, { turbo: { status: 429, retryAfter: '864' }, v3, 'nova-3': { ms: 5_900 } });
        const { text, order, tookMs } = await gw.say();
        assert.deepEqual([text, order], [SPOKEN, ['turbo', 'v3', 'nova-3']]);
        assert.ok(tookMs < 12_000, `took ${tookMs} ms`);
        assert.deepEqual(gw.codes(), ['groq_rate_limited', code]);
        t.mock.restoreAll();
    }
});

test('a Groq call that never answers reaches Cloudflare before the app gives up at 12 s', async t => {
    const gw = await gateway(t, { turbo: { hang: true } });
    const { text, order, tookMs } = await gw.say();
    assert.deepEqual([text, order, tookMs], [SPOKEN, ['turbo', 'nova-3'], 5_200]);
    gw.replies['nova-3'] = { ms: 5_900 };
    const slow = await gw.say();
    assert.equal(slow.text, SPOKEN);
    assert.ok(slow.tookMs < 12_000, `took ${slow.tookMs} ms`);
});

test('Cloudflare whisper takes over when Nova-3 fails, times out or answers without a transcript', async t => {
    for (const nova of [{ status: 400 }, { status: 429 }, { hang: true }, { body: '{}' }]) {
        const gw = await gateway(t, { turbo: { status: 500 }, 'nova-3': nova });
        const { text, order, calls } = await gw.say({ language: 'hi' });
        assert.deepEqual([text, order], [SPOKEN, ['turbo', 'nova-3', 'whisper']]);
        assert.equal(JSON.parse(String(calls[2].init.body)).language, 'hi');
        t.mock.restoreAll();
    }
});

const spent = { status: 429, retryAfter: '864' };

test('with both daily limits spent a long piece goes to Cloudflare whisper before Nova-3', async t => {
    const gw = await gateway(t, { turbo: spent, v3: spent });
    const first = await gw.say({ seconds: 12 });
    assert.deepEqual([first.text, first.order], [SPOKEN, ['turbo', 'v3', 'whisper']]);
    assert.deepEqual((await gw.say({ seconds: 12 })).order, ['whisper'], 'and while the pauses last');
    assert.deepEqual((await gw.say({ seconds: 10 })).order, ['whisper']);
    assert.deepEqual((await gw.say({ seconds: 9.9 })).order, ['nova-3']);
    assert.deepEqual((await gw.say({ seconds: 3 })).order, ['nova-3']);
    assert.deepEqual((await gw.say({ seconds: 12, mimeType: 'audio/webm' })).order, ['nova-3'], 'the length of other formats is unknown');
});

test('long pieces stay on Nova-3 unless both Groq models are out for the day', async t => {
    const short = { status: 429, retryAfter: '6' };
    for (const [turbo, v3] of [[short, short], [spent, short], [short, spent], [{ status: 429, retryAfter: '60' }, spent], [{ status: 429 }, spent], [spent, { status: 403 }], [spent, { status: 500 }], [{ status: 500 }, spent]] as const) {
        const gw = await gateway(t, { turbo, v3 });
        assert.equal((await gw.say({ seconds: 12 })).order.at(-1), 'nova-3', JSON.stringify([turbo, v3]));
        t.mock.restoreAll();
    }
    const gw = await gateway(t, { turbo: spent, v3: spent });
    await gw.say({ seconds: 12 });
    gw.wait(864);
    gw.replies.turbo = { status: 500 };
    assert.deepEqual((await gw.say({ seconds: 12 })).order, ['turbo', 'nova-3'], 'the pauses are over');
    Object.assign(gw.replies, { turbo: spent, v3: { status: 403 } });
    assert.deepEqual((await gw.say({ seconds: 12 })).order, ['turbo', 'v3', 'nova-3'], 'a refused model is not a spent one');
});

test('when whisper goes first and fails or hangs Nova-3 still answers in time', async t => {
    for (const whisper of [{ status: 500 }, { status: 429 }, { body: '{}' }, { hang: true }]) {
        const gw = await gateway(t, { turbo: spent, v3: spent, whisper, 'nova-3': { ms: 5_900 } });
        const { text, order, tookMs } = await gw.say({ seconds: 15 });
        assert.deepEqual([text, order], [SPOKEN, ['turbo', 'v3', 'whisper', 'nova-3']]);
        assert.ok(tookMs < 12_000, `took ${tookMs} ms`);
        t.mock.restoreAll();
    }
});

test('when every provider fails the caller gets the Groq status, or 502 when Groq never answered', async t => {
    const down = { v3: { status: 403 }, 'nova-3': { status: 429 }, whisper: { status: 429 } };
    for (const [turbo, status] of [[{ status: 429, retryAfter: '864' }, 429], [{ status: 401 }, 401], [{ status: 500 }, 500], [{ hang: true }, 502]] as const) {
        const gw = await gateway(t, { turbo, ...down });
        assert.equal((await gw.say()).status, status);
        assert.equal((await gw.say({ seconds: 12 })).status, status);
        assert.equal(gw.codes().at(-1), 'speech_failed');
        t.mock.restoreAll();
    }
});

test('a paused Groq is still asked once when Cloudflare fails too', async t => {
    const gw = await gateway(t, { turbo: { status: 429, retryAfter: '864' }, v3: { status: 429, retryAfter: '864' } });
    await gw.say();
    Object.assign(gw.replies, { turbo: {}, 'nova-3': { status: 500 }, whisper: { status: 500 } });
    const { text, order } = await gw.say();
    assert.deepEqual([text, order], [SPOKEN, ['nova-3', 'whisper', 'turbo']]);
});

test('HINTIO_SPEECH_PRIMARY=cloudflare asks Cloudflare first and Groq only when it fails', async t => {
    const gw = await gateway(t, {}, { HINTIO_SPEECH_PRIMARY: 'cloudflare' });
    assert.deepEqual((await gw.say()).order, ['nova-3']);
    Object.assign(gw.replies, { 'nova-3': { status: 500 }, whisper: { status: 500 } });
    assert.deepEqual((await gw.say()).order, ['nova-3', 'whisper', 'turbo']);
    gw.replies.turbo = { status: 500 };
    const last = await gw.say();
    assert.deepEqual([last.status, last.order], [500, ['nova-3', 'whisper', 'turbo']]);
    gw.replies.turbo = { status: 429, retryAfter: '864' };
    assert.deepEqual((await gw.say()).order, ['nova-3', 'whisper', 'turbo', 'v3']);
    gw.replies.v3 = { status: 429, retryAfter: '864' };
    const last429 = await gw.say();
    assert.deepEqual([last429.status, last429.order], [429, ['nova-3', 'whisper', 'v3', 'turbo']]);
});

test('without Cloudflare settings the Groq answer stands', async t => {
    const gw = await gateway(t, { turbo: { status: 429, retryAfter: '6' }, v3: { status: 429 } }, { CLOUDFLARE_ACCOUNT_ID: '' });
    const { status, order } = await gw.say();
    assert.deepEqual([status, order], [429, ['turbo', 'v3']]);
});

test('alerts and logs never carry the audio, the transcript or a key', async t => {
    const audio = Buffer.alloc(30, 7).toString('base64');
    for (const replies of [
        {},
        { turbo: { status: 429, retryAfter: '864' } },
        { turbo: { status: 429 }, v3: { status: 403, body: JSON.stringify({ error: { message: `Blocked for ${KEY}` } }) } },
        { turbo: { status: 401, body: JSON.stringify({ error: { message: `Invalid key ${KEY}` } }) }, 'nova-3': { status: 500 } },
        { turbo: { hang: true }, 'nova-3': { status: 429 }, whisper: { status: 403 } },
    ] as Replies[]) {
        const gw = await gateway(t, replies);
        await gw.say();
        await gw.say();
        const written = JSON.stringify(gw.alerts) + gw.logs.join('\n');
        for (const secret of [KEY, TOKEN, ACCOUNT, SPOKEN, audio]) assert.ok(!written.includes(secret), `${secret} leaked: ${written}`);
        t.mock.restoreAll();
    }
});
