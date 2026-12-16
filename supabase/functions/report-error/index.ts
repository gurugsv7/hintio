// Error reports from the desktop app (main process, no Origin) and the website (allowed origins only).
// Each report is cleaned again here, then stored and sent to the owner's Telegram by public.report_error.
// Reports carry what failed and where, never transcripts, answers, screenshots, keys or file contents.
import { reportError, scrub, type Severity } from '../_shared/errorAlerts.ts';

const webOrigins = new Set(['https://www.hintio.tech', 'https://hintio.tech', 'http://localhost:3000', 'http://localhost:5174']);
const codePattern = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;
const severities = new Set<Severity>(['critical', 'error', 'warning']);

// Per-instance cap per network. The database also caps alerts at 20 a minute overall.
const recent = new Map<string, number[]>();
function allow(ip: string) {
    const now = Date.now();
    const hits = (recent.get(ip) || []).filter(at => now - at < 60_000);
    const ok = hits.length < 30;
    if (ok) hits.push(now);
    if (recent.size > 5000) recent.clear();
    recent.set(ip, hits);
    return ok;
}

async function readJson(req: Request, max = 16_384): Promise<Record<string, unknown> | null> {
    if (Number(req.headers.get('content-length')) > max || !req.body) return null;
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > max) {
            await reader.cancel();
            return null;
        }
        chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, at);
        at += chunk.length;
    }
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
}

async function sha256(value: string) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

const text = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? scrub(value, max) : null);

Deno.serve(async req => {
    const origin = req.headers.get('origin');
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin', 'Content-Type': 'application/json' });
    const reply = (status: number, body: unknown = null) => new Response(body === null ? null : JSON.stringify(body), { status, headers });
    if (origin) {
        if (!webOrigins.has(origin)) return reply(403);
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
        headers.set('Access-Control-Allow-Headers', 'content-type');
    }
    if (req.method === 'OPTIONS') return reply(204);
    if (req.method !== 'POST') return reply(405);

    const body = await readJson(req).catch(() => null);
    if (!body) return reply(400, { error: 'Invalid report' });
    const source = origin ? 'web' : 'desktop';
    if (body.source !== source) return reply(400, { error: 'Invalid source' });
    const code = typeof body.code === 'string' ? body.code.toLowerCase() : '';
    if (!codePattern.test(code)) return reply(400, { error: 'Invalid code' });
    const ip = (req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
    if (!allow(ip)) return reply(429, { error: 'Too many reports' });

    const requested = typeof body.severity === 'string' && severities.has(body.severity as Severity) ? (body.severity as Severity) : 'error';
    const severity: Severity = body.test === true ? 'test' : requested;
    const session = typeof body.session === 'string' && /^HGW-[a-f0-9]{64}$/.test(body.session) ? await sha256(body.session) : null;
    const installId = typeof body.installId === 'string' && /^[0-9a-f-]{36}$/i.test(body.installId) ? body.installId.slice(0, 8) : null;
    const stack = text(body.stack, 1200)
        ?.split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .slice(0, 6)
        .join('\n');
    const status = Number(body.status);
    const context: Record<string, unknown> = {};
    for (const [key, max] of [
        ['where', 60],
        ['os', 40],
        ['distribution', 20],
        ['page', 120],
        ['browser', 80],
    ] as const) {
        const value = text(body[key], max);
        if (value) context[key] = value;
    }
    if (Number.isInteger(status) && status >= 0 && status < 1000) context.status = status;

    await reportError({
        source,
        severity,
        code,
        title: text(body.title, 160) || code,
        detail: [text(body.message, 500), stack, context.where ? `at ${context.where}` : null].filter(Boolean).join('\n') || null,
        appVersion: text(body.appVersion, 32),
        context,
        sessionHash: session,
        who: session ? null : installId ? `install ${installId}` : null,
    });
    return reply(202, { ok: true });
});
