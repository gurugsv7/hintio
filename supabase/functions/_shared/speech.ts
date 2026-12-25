// Speech to text for the managed gateway: Groq first (turbo, then the larger Whisper), Cloudflare Workers AI
// as the backup. Kept apart from the gateway so test/speech.test.ts can run it with a fake fetch and clock.
import { describeError, scrub, type Severity } from './errorAlerts.ts';

function env(name: string): string {
    // deno-lint-ignore no-explicit-any
    return ((globalThis as any).Deno?.env?.get(name) || '').trim();
}

// Groq's limits apply to the whole organization. When it answers 429, log which limit tripped
// (its rate-limit headers carry no secrets) so the right one can be raised.
function logRateLimit(provider: string, response: Response) {
    const details: Record<string, string> = {};
    response.headers.forEach((value, name) => {
        if (name === 'retry-after' || name.startsWith('x-ratelimit-')) details[name] = value;
    });
    console.warn(`[speech] ${provider} rate limited (${response.status})`, JSON.stringify(details));
    return Object.entries(details)
        .map(([name, value]) => `${name.replace('x-ratelimit-', '')}=${value}`)
        .join(' ');
}
export type Alert = (severity: Severity, code: string, title: string, detail?: string) => void;
// The provider's own error text (never the audio or prompt), shortened.
export async function providerError(response: Response) {
    const text = await response.text().catch(() => '');
    try {
        const e = JSON.parse(text);
        const err = e?.error ?? e?.errors?.[0] ?? e;
        return scrub([err?.type, err?.code].filter(Boolean).join('/') + (err?.message ? ': ' + err.message : ''), 400) || scrub(text, 400);
    } catch {
        return scrub(text, 400);
    }
}

// Groq's refusals come in streaks (its limits are per minute, hour and day). While one lasts, speech
// goes to Cloudflare first instead of paying a refused Groq round trip for every piece. The pause is as
// long as Groq asks for: seconds for the per-minute limit, many minutes once the daily one is spent. It is
// kept per gateway instance, and instances are short-lived, so it is best effort and capped at 15 minutes.
// Groq documents its limits per model, so each model has its own pause. A wait of over a minute means the
// daily limit ("spent"), not the per-minute one.
const MAX_PAUSE_MS = 900_000;
type GroqModel = { id: string; name: string; code: string; title: string; pausedUntil: number; spent: boolean };
const turbo: GroqModel = { id: 'whisper-large-v3-turbo', name: 'groq', code: 'groq', title: 'Groq speech', pausedUntil: 0, spent: false };
const largeV3: GroqModel = { id: 'whisper-large-v3', name: 'groq v3', code: 'groq_v3', title: 'Groq whisper-large-v3 speech', pausedUntil: 0, spent: false };
const paused = (model: GroqModel) => Date.now() < model.pausedUntil;
function pauseGroq(model: GroqModel, response: Response) {
    const seconds = Number(response.headers.get('retry-after'));
    model.pausedUntil = Date.now() + Math.min(seconds > 0 ? seconds * 1000 : 20_000, MAX_PAUSE_MS);
    model.spent = seconds > 60;
}

async function transcribeOnGroq(
    model: GroqModel,
    key: string,
    audio: Uint8Array,
    mimeType: string,
    language: string,
    alert: Alert,
    tried: string[]
): Promise<Response | null> {
    const form = new FormData();
    form.append('file', new Blob([audio], { type: mimeType }), 'audio.' + (mimeType === 'audio/wav' ? 'wav' : 'webm'));
    form.append('model', model.id);
    form.append('response_format', 'text');
    form.append('language', language.split('-')[0]);
    try {
        const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + key },
            body: form,
            // Groq answers a full 30 s piece in under 2 s. The desktop app gives up on a piece after 12 s,
            // so a hang has to end early enough for Nova-3 (up to 6 s) to still be in time.
            signal: AbortSignal.timeout(5_000),
        });
        tried.push(`${model.name} ${response.status}`);
        if (response.status === 429) {
            alert('warning', `${model.code}_rate_limited`, `${model.title} refused (rate limit)`, logRateLimit(model.name, response));
            pauseGroq(model, response);
        } else if (!response.ok) {
            const detail = await providerError(response.clone());
            if (response.status === 403 && model === largeV3) {
                // Turbo accepted this key, so the project most likely does not allow this model.
                alert('warning', 'groq_v3_not_allowed', 'Groq refused whisper-large-v3 (403): check that the project allows it', detail);
                model.pausedUntil = Date.now() + MAX_PAUSE_MS;
                model.spent = false;
            } else if (response.status === 401 || response.status === 403) {
                alert('critical', 'groq_key_rejected', 'Groq rejected the speech API key', detail);
            } else alert('error', `${model.code}_${response.status}`, `${model.title} failed (${response.status})`, detail);
        } else {
            console.log(`[speech] served by groq ${model.id}`);
        }
        return response;
    } catch (error) {
        console.warn(`[speech] ${model.name} unreachable or timed out`);
        tried.push(`${model.name} unreachable`);
        alert('warning', `${model.code}_unreachable`, `${model.title} unreachable or timed out`, describeError(error, 200));
        return null;
    }
}

// Free overflow for speech on Cloudflare Workers AI, used only when CLOUDFLARE_ACCOUNT_ID and
// CLOUDFLARE_AI_TOKEN are set. Deepgram Nova-3 answers in about 0.4 s. Whisper takes about 2 s and is
// kept only for audio Nova-3 rejects, such as a language it does not support. Both draw on the
// account's free daily Workers AI allowance; once it is spent Cloudflare refuses, and the caller sees
// the original "busy". Any unexpected answer counts as a failure.
// Whisper uses about a tenth of Nova-3's allowance per audio minute. So once every Groq model is spent for
// the day, pieces of 10 s or more go to Whisper first, to make the allowance last. Short pieces stay on
// Nova-3, where the wait shows most.
const STRETCH_SECONDS = 10;
// The desktop app sends 16 kHz mono 16-bit WAV: a 44-byte header, then 32,000 bytes a second.
const wavSeconds = (audio: Uint8Array, mimeType: string) => (mimeType === 'audio/wav' ? (audio.length - 44) / 32_000 : 0);
async function transcribeOnCloudflare(
    audio: Uint8Array,
    audioBase64: string,
    mimeType: string,
    language: string,
    alert: Alert,
    tried: string[]
): Promise<string | null> {
    const account = env('CLOUDFLARE_ACCOUNT_ID');
    const token = env('CLOUDFLARE_AI_TOKEN');
    if (!/^[a-f0-9]{32}$/.test(account) || !token) {
        tried.push('cloudflare not configured');
        return null;
    }
    const lang = language.split('-')[0];
    const whisperFirst = [turbo, largeV3].every(model => paused(model) && model.spent) && wavSeconds(audio, mimeType) >= STRETCH_SECONDS;
    const run = (model: string, contentType: string, body: BodyInit, timeoutMs: number) =>
        fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': contentType },
            body,
            signal: AbortSignal.timeout(timeoutMs),
        });
    // deno-lint-ignore no-explicit-any
    const attempts: Array<{ name: string; send: () => Promise<Response>; read: (body: any) => unknown }> = [
        {
            name: 'nova-3',
            send: () => run(`@cf/deepgram/nova-3?smart_format=true&language=${encodeURIComponent(lang)}`, mimeType, audio, 6_000),
            read: body => body?.result?.results?.channels?.[0]?.alternatives?.[0]?.transcript,
        },
        {
            name: 'whisper',
            // When it goes first, Nova-3 (up to 6 s) still has to fit inside the app's 12 s.
            send: () =>
                run('@cf/openai/whisper-large-v3-turbo', 'application/json', JSON.stringify({ audio: audioBase64, language: lang }), whisperFirst ? 4_000 : 10_000),
            read: body => body?.result?.text,
        },
    ];
    if (whisperFirst) attempts.reverse();
    for (const { name, send, read } of attempts) {
        try {
            const response = await send();
            tried.push(`${name} ${response.status}`);
            if (!response.ok) {
                const limits = response.status === 429 ? logRateLimit(`cloudflare ${name}`, response) : '';
                if (response.status !== 429) console.warn(`[speech] cloudflare ${name} failed (${response.status})`);
                const detail = [limits, await providerError(response)].filter(Boolean).join(' · ');
                if (response.status === 429)
                    alert('error', `cloudflare_${name}_429`, `Cloudflare ${name} refused speech (free daily allowance used up?)`, detail);
                else if (response.status === 401 || response.status === 403)
                    alert('critical', 'cloudflare_token_rejected', 'Cloudflare rejected the Workers AI token', detail);
                else alert('warning', `cloudflare_${name}_${response.status}`, `Cloudflare ${name} speech failed (${response.status})`, detail);
                continue;
            }
            const text = read(await response.json());
            if (typeof text === 'string') {
                console.log(`[speech] served by cloudflare ${name}`);
                return text.trim();
            }
            console.warn(`[speech] cloudflare ${name} returned no transcript`);
            alert('warning', `cloudflare_${name}_empty`, `Cloudflare ${name} answered without a transcript`);
        } catch (error) {
            console.warn(`[speech] cloudflare ${name} unreachable or timed out`);
            tried.push(`${name} unreachable`);
            alert('warning', `cloudflare_${name}_unreachable`, `Cloudflare ${name} unreachable or timed out`, describeError(error, 200));
        }
    }
    return null;
}

// Turns one checked piece of audio into text. The answer's body is the transcript when it is ok; otherwise
// its status is all the caller may pass on.
export async function transcribe(
    key: string,
    audio: Uint8Array,
    audioBase64: string,
    mimeType: string,
    language: string,
    alert: Alert
): Promise<Response> {
    // Groq is first: it is free and fast. Cloudflare goes first for everyone when the
    // HINTIO_SPEECH_PRIMARY secret is "cloudflare" (for a Groq outage, or a test).
    const cloudflareFirst = env('HINTIO_SPEECH_PRIMARY') === 'cloudflare';
    const tried: string[] = [];
    const onGroq = (model: GroqModel) => transcribeOnGroq(model, key, audio, mimeType, language, alert, tried);
    const onCloudflare = () => transcribeOnCloudflare(audio, audioBase64, mimeType, language, alert, tried);
    let text = cloudflareFirst ? await onCloudflare() : null;
    // Turbo's answer. When everything fails, its status is the one the caller gets.
    let groq: Response | null = null;
    if (text === null) {
        const turboPaused = paused(turbo);
        if (!turboPaused) groq = await onGroq(turbo);
        // Only a rate limit leads to the larger model: any other failure would most likely repeat there.
        if ((turboPaused || groq?.status === 429) && !paused(largeV3)) {
            await groq?.body?.cancel();
            const second = await onGroq(largeV3);
            if (second?.ok) return second;
            await second?.body?.cancel();
        }
        if (!groq?.ok && !cloudflareFirst) text = await onCloudflare();
        // Nothing else is left, so ask a paused turbo once anyway.
        if (text === null && turboPaused) groq = await onGroq(turbo);
    }
    if (text !== null) {
        await groq?.body?.cancel();
        return new Response(text, { status: 200 });
    }
    const upstream = groq ?? new Response(null, { status: 502 });
    if (!upstream.ok)
        alert('error', 'speech_failed', 'Speech failed on every provider: the user got no transcript', `${language} · ${tried.join(' → ')}`);
    return upstream;
}
