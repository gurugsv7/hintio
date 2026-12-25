import test from 'node:test';
import assert from 'node:assert/strict';
import {
    classifyBilling,
    classifyTrial,
    describeError,
    markReported,
    scrub,
    slug,
    withErrorAlerts,
} from '../supabase/functions/_shared/errorAlerts.ts';
import { createBillingService } from '../supabase/functions/_shared/billing.ts';

// Captures what the edge helpers would send to public.report_error.
function captureReports() {
    const calls: Record<string, unknown>[] = [];
    const realFetch = globalThis.fetch;
    const g = globalThis as unknown as { Deno?: unknown; EdgeRuntime?: unknown };
    const pending: Promise<unknown>[] = [];
    g.Deno = { env: { get: (name: string) => ({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service' })[name] } };
    g.EdgeRuntime = { waitUntil: (task: Promise<unknown>) => pending.push(task) };
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        assert.equal(url, 'https://example.supabase.co/rest/v1/rpc/report_error');
        calls.push(JSON.parse(String(init.body)));
        return new Response(null, { status: 200 });
    }) as typeof fetch;
    return {
        calls,
        settle: () => Promise.all(pending),
        restore() {
            globalThis.fetch = realFetch;
            delete g.Deno;
            delete g.EdgeRuntime;
        },
    };
}

test('secrets, emails, card-like numbers and user folders never reach a report', () => {
    const cleaned = scrub(
        'key sk-proj-abcdef1234567890 groq gsk_ABCDEF12345678 session HGW-' + 'a'.repeat(64) +
            ' jwt eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4 Bearer abc.def-ghi123 mail a.person+x@example.co.in' +
            ' card 4111 1111 1111 1111 at C:\\Users\\Priya Sharma\\AppData\\x.js and /Users/priya/app url ?token=abc123&x=1'
    );
    for (const leaked of ['sk-proj-abc', 'gsk_ABC', 'aaaaaaaa', 'eyJhbGci', 'abc.def-ghi123', 'a.person', '4111', 'Priya', 'priya', 'abc123'])
        assert.ok(!cleaned.includes(leaked), `${leaked} leaked: ${cleaned}`);
    assert.match(cleaned, /sk-… groq gsk_… session HGW-… jwt <token> Bearer … mail <email> card <number> at ~\\AppData\\x\.js and ~\/app url \?token=…&x=1/);
    assert.equal(scrub('x'.repeat(700), 600).length, 600);
});

test('error descriptions keep the type, message and first stack lines', () => {
    const error = new TypeError('Cannot read properties of undefined');
    error.stack = 'TypeError: Cannot read properties of undefined\n    at a (C:\\Users\\bob\\x.ts:1:2)\n    at b\n    at c\n    at d\n    at e';
    assert.equal(describeError(error), 'TypeError: Cannot read properties of undefined\nat a (~\\x.ts:1:2)\nat b\nat c\nat d');
    assert.equal(slug('Invoice amount or currency mismatch!'), 'invoice-amount-or-currency-mismatch');
});

test('payment errors that can leave a payer without access are critical; sign-in prompts are not errors', () => {
    assert.equal(classifyBilling(503, 'Webhook processing unavailable'), 'critical');
    assert.equal(classifyBilling(409, 'Purchase ownership or plan needs support review.'), 'critical');
    assert.equal(classifyBilling(403, 'Invalid webhook signature'), 'critical');
    assert.equal(classifyBilling(403, 'This purchase belongs to another account.'), 'error');
    assert.equal(classifyBilling(401, 'Sign in to manage your purchase.'), null);
    assert.equal(classifyBilling(410, 'The holiday offer has ended.'), null);
    assert.equal(classifyBilling(400, 'Invalid plan'), 'warning');
    assert.equal(classifyTrial(409, 'A free trial has already been used'), null);
    assert.equal(classifyTrial(403, 'Free trials are no longer available.'), null);
    assert.equal(classifyTrial(503, 'Trial service is unavailable.'), 'error');
});

test('wrapped functions report error answers and crashes, and skip what the handler already reported', async () => {
    const reports = captureReports();
    try {
        const failing = withErrorAlerts('billing', 'razorpay-webhook', () => Response.json({ error: 'Webhook receipt pending' }, { status: 503 }), classifyBilling);
        assert.equal((await failing(new Request('https://x/razorpay-webhook', { method: 'POST' }))).status, 503);
        const crashing = withErrorAlerts('trial', 'claim-trial-access', () => {
            throw new RangeError('boom');
        }, classifyTrial);
        const crashed = await crashing(new Request('https://x/claim-trial-access', { method: 'POST' }));
        assert.equal(crashed.status, 500);
        assert.deepEqual(await crashed.json(), { error: 'Service temporarily unavailable. Please retry.' });
        const signedOut = withErrorAlerts('billing', 'manage-billing', () => Response.json({ error: 'Sign in' }, { status: 401 }), classifyBilling);
        await signedOut(new Request('https://x/manage-billing', { method: 'POST' }));
        const already = withErrorAlerts('billing', 'manage-billing', () => markReported(Response.json({ error: 'x' }, { status: 500 })), classifyBilling);
        await already(new Request('https://x/manage-billing', { method: 'POST' }));
        await reports.settle();

        assert.equal(reports.calls.length, 2);
        assert.deepEqual(
            { ...reports.calls[0], p_context: undefined },
            {
                p_source: 'billing',
                p_severity: 'critical',
                p_code: 'razorpay-webhook_503:webhook-receipt-pending',
                p_title: 'razorpay-webhook answered 503: Webhook receipt pending',
                p_detail: null,
                p_app_version: null,
                p_context: undefined,
                p_key_hash: null,
                p_session_hash: null,
                p_who: null,
            }
        );
        assert.equal(reports.calls[1].p_severity, 'critical');
        assert.equal(reports.calls[1].p_code, 'claim-trial-access_crashed');
        assert.match(String(reports.calls[1].p_detail), /^RangeError: boom\n/);
    } finally {
        reports.restore();
    }
});

test('the test mark cannot silence a payment alert', async () => {
    const reports = captureReports();
    try {
        const failing = withErrorAlerts('billing', 'razorpay-webhook', () => Response.json({ error: 'x' }, { status: 503 }), classifyBilling);
        await failing(new Request('https://x/razorpay-webhook', { method: 'POST', headers: { 'X-Hintio-Audit': '1' } }));
        await reports.settle();
        assert.deepEqual(reports.calls.map(c => c.p_severity), ['critical']);
    } finally {
        reports.restore();
    }
});

test('an unexpected payment failure is reported with what broke, once', async () => {
    const reports = captureReports();
    try {
        const admin = {
            auth: {
                getUser: async () => {
                    throw new Error('auth service exploded');
                },
            },
        };
        const service = createBillingService({ admin, env: () => undefined });
        const handler = withErrorAlerts('billing', 'manage-billing', service.manage, classifyBilling);
        const response = await handler(
            new Request('https://x/functions/v1/manage-billing', { method: 'POST', headers: { authorization: 'Bearer jwt-token-value' }, body: '{}' })
        );
        assert.equal(response.status, 500);
        await reports.settle();
        assert.equal(reports.calls.length, 1);
        assert.equal(reports.calls[0].p_code, 'manage-billing_unexpected');
        assert.equal(reports.calls[0].p_severity, 'critical');
        assert.match(String(reports.calls[0].p_detail), /^Error: auth service exploded/);
    } finally {
        reports.restore();
    }
});

test('sandbox payment failures are stored as tests, never sent', async () => {
    const reports = captureReports();
    try {
        const admin = { auth: { getUser: async () => Promise.reject(new Error('sandbox down')) } };
        const service = createBillingService({ admin, env: () => undefined, mode: 'test' });
        await service.manage(new Request('https://x/functions/v1/test-manage-billing', { method: 'POST', headers: { authorization: 'Bearer t' }, body: '{}' }));
        await reports.settle();
        assert.equal(reports.calls[0].p_severity, 'test');
    } finally {
        reports.restore();
    }
});
