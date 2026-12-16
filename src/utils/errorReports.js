const os = require('node:os');

// Sends app errors to the website's report-error function, which stores them and sends them to the owner's
// Telegram. Only while usage analytics is on (Settings → Privacy & Data). A report says what failed, where,
// the app version and OS, with a cleaned message and stack lines. The live session token goes along so the
// server can name the licence; it is hashed there and never stored. Never transcripts, answers, screenshots,
// prompts, keys or file contents.
const codePattern = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;
const REPEAT_GAP_MS = 60_000;
const MAX_PER_TEN_MINUTES = 30;
const MAX_EARLY = 10;

const redactions = [
    [/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-…'],
    [/\bgsk_[A-Za-z0-9]{8,}/g, 'gsk_…'],
    [/\bHGW-[a-f0-9]{8,}/gi, 'HGW-…'],
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '<token>'],
    [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 …'],
    [/\b((?:api_?key|key|token|secret|password|signature)=)[^&\s"']+/gi, '$1…'],
    [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>'],
    [/\b\d[\d -]{10,}\d\b/g, '<number>'],
    // User folders (names may contain spaces), then the installed app's own files.
    [/[A-Za-z]:[\\/]+Users[\\/]+(?:[^\\/\n]+(?=[\\/])|[^\\/\s]+)/gi, '~'],
    [/\/(?:Users|home)\/(?:[^/\n]+(?=\/)|[^/\s]+)/g, '~'],
    [/[^\s()'"]*app\.asar[\\/]/gi, 'app/'],
];

function scrub(value, max = 500) {
    let text = typeof value === 'string' ? value : value == null ? '' : String(value);
    for (const [pattern, replacement] of redactions) text = text.replace(pattern, replacement);
    text = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim();
    return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function describeError(error) {
    if (!(error instanceof Error)) return { message: scrub(error) };
    const stack = (error.stack || '')
        .split('\n')
        .slice(1, 7)
        .map(line => line.trim())
        .filter(Boolean)
        .join('\n');
    return { message: scrub(`${error.name}: ${error.message}${error.code ? ` (${error.code})` : ''}`), stack: scrub(stack, 1200).replace(/\\/g, '/') };
}

function createErrorReporter({ endpoint, isEnabled, getInstallId, getSession, version, distribution, audit = false, fetchImpl = fetch, now = Date.now }) {
    const lastSent = new Map();
    let recent = [];

    function report(code, title, { error, message, stack, severity = 'error', status, where } = {}) {
        try {
            if (!endpoint || !codePattern.test(code) || !isEnabled()) return Promise.resolve(false);
            const at = now();
            if (at - (lastSent.get(code) || 0) < REPEAT_GAP_MS) return Promise.resolve(false);
            recent = recent.filter(t => at - t < 600_000);
            if (recent.length >= MAX_PER_TEN_MINUTES) return Promise.resolve(false);
            lastSent.set(code, at);
            recent.push(at);
            const described = error !== undefined ? describeError(error) : {};
            const session = getSession?.();
            const body = {
                source: 'desktop',
                code,
                title: scrub(title, 160),
                severity: ['critical', 'error', 'warning'].includes(severity) ? severity : 'error',
                message: message !== undefined ? scrub(message) : described.message,
                stack: stack !== undefined ? scrub(stack, 1200) : described.stack,
                where: where ? scrub(where, 60) : undefined,
                status: Number.isInteger(status) ? status : undefined,
                appVersion: version,
                os: `${process.platform} ${os.release()}`,
                distribution,
                installId: getInstallId?.() || undefined,
                session: typeof session === 'string' && /^HGW-[a-f0-9]{64}$/.test(session) ? session : undefined,
                test: audit || undefined,
            };
            return Promise.resolve(
                fetchImpl(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                    redirect: 'error',
                    signal: AbortSignal.timeout(5000),
                })
            )
                .then(response => response?.ok === true)
                .catch(() => false);
        } catch {
            // Error reporting must never cause an error of its own.
            return Promise.resolve(false);
        }
    }

    return { report };
}

// One reporter for the whole main process. Errors raised before it is configured (during startup) wait for it.
let active = null;
let early = [];

function configureErrorReports(options) {
    active = createErrorReporter(options);
    const waiting = early;
    early = [];
    for (const args of waiting) void active.report(...args);
    return active;
}

function reportAppError(code, title, options = {}) {
    if (active) return active.report(code, title, options);
    if (early.length < MAX_EARLY) early.push([code, title, options]);
    return Promise.resolve(false);
}

// For the renderer's reports: only short codes, titles and cleaned text cross the IPC boundary.
function reportFromRenderer(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return Promise.resolve(false);
    const code = typeof input.code === 'string' ? `renderer_${input.code}`.toLowerCase().slice(0, 64) : '';
    if (!codePattern.test(code) || typeof input.title !== 'string') return Promise.resolve(false);
    return reportAppError(code, input.title, {
        message: typeof input.message === 'string' ? input.message : undefined,
        stack: typeof input.stack === 'string' ? input.stack.split('\n').slice(0, 6).join('\n') : undefined,
        severity: input.severity,
        where: typeof input.where === 'string' ? input.where : undefined,
    });
}

module.exports = { configureErrorReports, reportAppError, reportFromRenderer, createErrorReporter, scrub, describeError };
