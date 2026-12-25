// Reports errors to public.report_error, which stores them, groups repeats and sends them to the owner's
// Telegram (see supabase/migrations/20261216090000_error_alerts.sql). Reporting never throws and never
// delays a response: the request finishes in the background through EdgeRuntime.waitUntil.
export type Severity = 'critical' | 'error' | 'warning' | 'test';
export type ErrorReport = {
    source: string;
    severity: Severity;
    code: string;
    title: string;
    detail?: string | null;
    appVersion?: string | null;
    context?: Record<string, unknown> | null;
    keyHash?: string | null;
    sessionHash?: string | null;
    who?: string | null;
};

// Secrets and personal details that must never reach the chat, even inside an upstream error message.
const redactions: Array<[RegExp, string]> = [
    [/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-…'],
    [/\bgsk_[A-Za-z0-9]{8,}/g, 'gsk_…'],
    [/\bHGW-[a-f0-9]{8,}/gi, 'HGW-…'],
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '<token>'],
    [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 …'],
    [/\b((?:api_?key|key|token|secret|password|signature)=)[^&\s"']+/gi, '$1…'],
    [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>'],
    [/\b\d[\d -]{10,}\d\b/g, '<number>'],
    // User folders, including names with spaces ("C:\\Users\\Priya Sharma\\...").
    [/[A-Za-z]:[\\/]+Users[\\/]+(?:[^\\/\n]+(?=[\\/])|[^\\/\s]+)/gi, '~'],
    [/\/(?:Users|home)\/(?:[^/\n]+(?=\/)|[^/\s]+)/g, '~'],
];

export function scrub(value: unknown, max = 600): string {
    let text = typeof value === 'string' ? value : value == null ? '' : String(value);
    for (const [pattern, replacement] of redactions) text = text.replace(pattern, replacement);
    text = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim();
    return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

// The error's type, message and first few stack lines, cleaned.
export function describeError(error: unknown, max = 900): string {
    if (!(error instanceof Error)) return scrub(error, max);
    const frames = (error.stack || '')
        .split('\n')
        .slice(1, 5)
        .map(line => line.trim())
        .filter(Boolean);
    return scrub([`${error.name}: ${error.message}`, ...frames].join('\n'), max);
}

// A short, stable code segment from a message: "Invoice amount or currency mismatch" -> "invoice-amount-or-currency-mismatch".
export function slug(text: string, max = 40): string {
    return (
        text
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, max)
            .replace(/-+$/, '') || 'unknown'
    );
}

function env(name: string): string {
    try {
        // deno-lint-ignore no-explicit-any
        return ((globalThis as any).Deno?.env?.get(name) || '').trim();
    } catch {
        return '';
    }
}

export function reportError(report: ErrorReport): Promise<void> {
    const url = env('SUPABASE_URL');
    const key = env('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !key) return Promise.resolve();
    const task = fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/report_error', {
        method: 'POST',
        headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            p_source: report.source,
            p_severity: report.severity,
            p_code: report.code.replace(/[^A-Za-z0-9_.:/-]/g, '-').slice(0, 80),
            p_title: scrub(report.title, 160) || report.code,
            p_detail: report.detail ? scrub(report.detail, 1500) : null,
            p_app_version: report.appVersion ?? null,
            p_context: report.context ?? null,
            p_key_hash: report.keyHash ?? null,
            p_session_hash: report.sessionHash ?? null,
            p_who: report.who ? scrub(report.who, 120) : null,
        }),
        signal: AbortSignal.timeout(8000),
    })
        .then(async response => {
            if (!response.ok) console.warn('[alerts] report_error answered', response.status, (await response.text()).slice(0, 200));
            else await response.body?.cancel();
        })
        .catch(error => console.warn('[alerts] report failed:', error?.message || error));
    try {
        // deno-lint-ignore no-explicit-any
        (globalThis as any).EdgeRuntime?.waitUntil?.(task);
    } catch {
        // Outside the edge runtime the caller may await the returned promise.
    }
    return task;
}

// Responses whose error the handler already reported in more detail, so the wrapper skips them.
const reported = new WeakSet<Response>();
export function markReported(response: Response): Response {
    reported.add(response);
    return response;
}

export type Classify = (status: number, message: string) => Severity | null;

async function errorMessage(response: Response): Promise<string> {
    try {
        const text = await response.clone().text();
        if (!text) return '';
        try {
            const body = JSON.parse(text);
            return scrub(body?.error ?? body?.message ?? '', 300);
        } catch {
            return scrub(text, 300);
        }
    } catch {
        return '';
    }
}

// Wraps a Deno.serve handler: a crash is reported as critical (and answered 500), and an error response is
// reported when classify gives it a severity. `name` is the function's slug, used in the code and title.
// `heedAuditMark` stores errors from requests marked X-Hintio-Audit: 1 as tests, which are never sent. Anyone can
// send that header, so leave it off for payments and trials.
export function withErrorAlerts(
    source: string,
    name: string,
    handler: (req: Request) => Response | Promise<Response>,
    classify: Classify,
    { heedAuditMark = false }: { heedAuditMark?: boolean } = {}
): (req: Request) => Promise<Response> {
    return async (req: Request) => {
        const audit = heedAuditMark && req.headers.get('x-hintio-audit') === '1';
        let response: Response;
        try {
            response = await handler(req);
        } catch (error) {
            void reportError({ source, severity: audit ? 'test' : 'critical', code: `${name}_crashed`, title: `${name} crashed`, detail: describeError(error) });
            return new Response(JSON.stringify({ error: 'Service temporarily unavailable. Please retry.' }), {
                status: 500,
                headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
            });
        }
        if (response.status >= 400 && !reported.has(response)) {
            const message = await errorMessage(response);
            const severity = classify(response.status, message);
            if (severity)
                void reportError({
                    source,
                    severity: audit ? 'test' : severity,
                    code: `${name}_${response.status}${message ? ':' + slug(message) : ''}`,
                    title: `${name} answered ${response.status}${message ? ': ' + message : ''}`,
                    context: { method: req.method },
                });
        }
        return response;
    };
}

// Payment paths: anything that can leave a payer without access is critical.
export const classifyBilling: Classify = (status, message) => {
    if (status >= 500 || status === 409) return 'critical';
    if (status === 403) return /signature/i.test(message) ? 'critical' : 'error';
    if (status === 401 || status === 405 || status === 410) return null;
    return 'warning';
};

// Trial claims: refusals that are part of the rules (signed out, trial already used, trials paused) are not errors.
export const classifyTrial: Classify = (status, message) => {
    if (status >= 500) return 'error';
    if (status === 401 || status === 405 || status === 409) return null;
    if (status === 403 && /no longer available/i.test(message)) return null;
    return 'warning';
};

export const classifyServerOnly: Classify = status => (status >= 500 ? 'error' : null);

// The analytics dashboard: also flags anyone who tried to open it without being the owner.
export const classifyAdmin: Classify = status => (status >= 500 ? 'error' : status === 401 || status === 403 ? 'warning' : null);
