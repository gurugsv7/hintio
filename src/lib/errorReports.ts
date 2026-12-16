import { analyticsEnabled, analyticsFunctionsUrl, getAnalyticsChoice, analyticsPrivacySignal } from './productAnalytics';
import { buildWebErrorReport, type ErrorReportOptions } from './errorReportShape';
export { messageCode } from './errorReportShape';

// Website errors go to the report-error function, which stores them and sends them to the owner's Telegram.
// Sent only while analytics is allowed (the footer preference). A report has no identifiers or cookies:
// what failed, the page, the browser family and a cleaned error message. Never typed text or card details.

const MAX_REPORTS_PER_PAGE = 20;
const REPEAT_GAP_MS = 30_000;
const lastSent = new Map<string, number>();
let sentCount = 0;

export function canReportErrors() {
    // Browsers sending Global Privacy Control or Do Not Track get anonymous counting only, so no error reports.
    return analyticsEnabled && getAnalyticsChoice() === 'allow' && !analyticsPrivacySignal();
}

export function reportWebError(code: string, title: string, options: ErrorReportOptions = {}) {
    try {
        if (!canReportErrors() || sentCount >= MAX_REPORTS_PER_PAGE) return;
        const now = Date.now();
        if (now - (lastSent.get(code) ?? 0) < REPEAT_GAP_MS) return;
        lastSent.set(code, now);
        sentCount++;
        const body = JSON.stringify(buildWebErrorReport(code, title, options, window.location.pathname, navigator.userAgent));
        // text/plain keeps this a simple request (no preflight); keepalive lets it finish while the page unloads.
        void fetch(`${analyticsFunctionsUrl}/report-error`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body,
            keepalive: true,
            credentials: 'omit',
        }).catch(() => {});
    } catch {
        // Error reporting must never break the page.
    }
}

// Uncaught script errors and promise failures from this site's own code.
export function installWebErrorReporting() {
    window.addEventListener('error', event => {
        // Cross-origin scripts and extensions only say "Script error." with no details.
        if (!event.error && (!event.message || event.message === 'Script error.')) return;
        if (event.filename && !event.filename.startsWith(window.location.origin)) return;
        const file = event.filename ? event.filename.split('/').pop() : '';
        reportWebError('page_error', 'Website script error', { error: event.error ?? event.message, where: file ? `${file}:${event.lineno}` : undefined });
    });
    window.addEventListener('unhandledrejection', event => {
        reportWebError('page_promise_failed', 'Website action failed without being handled', { error: event.reason });
    });
}
