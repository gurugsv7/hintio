import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as errorAlerts from '../supabase/functions/_shared/errorAlerts.ts';
import * as trialCredentials from '../supabase/functions/_shared/trialCredentials.ts';

type Sent = { url: string; headers: Headers; body: Record<string, unknown> };

// Runs the real function with a stand-in for Deno, the database and the network.
async function call(body: string, headers: Record<string, string> = {}, databaseDown = false) {
    const sent: Sent[] = [];
    const pending: Promise<unknown>[] = [];
    let handler!: (req: Request) => Promise<Response>;
    const g = globalThis as unknown as { Deno?: unknown; EdgeRuntime?: unknown };
    const realFetch = globalThis.fetch;
    const env: Record<string, string> = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' };
    g.Deno = { env: { get: (name: string) => env[name] }, serve: (h: typeof handler) => (handler = h) };
    g.EdgeRuntime = { waitUntil: (task: Promise<unknown>) => pending.push(task) };
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        sent.push({ url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
        return url.endsWith('/managed-runtime') ? Response.json({ error: 'refused' }, { status: 403 }) : new Response(null, { status: 200 });
    }) as typeof fetch;
    try {
        const source = readFileSync(new URL('../supabase/functions/resolve-provider-secrets/index.ts', import.meta.url), 'utf8');
        const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
        const createClient = () => ({ rpc: async () => (databaseDown ? { error: { message: 'down' } } : { data: true }) });
        const modules: Record<string, unknown> = { '../_shared/errorAlerts.ts': errorAlerts, '../_shared/trialCredentials.ts': trialCredentials };
        new Function('require', 'exports', outputText)((name: string) => modules[name] ?? { createClient }, {});
        const response = await handler(
            new Request('https://x/resolve-provider-secrets', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body })
        );
        await Promise.all(pending);
        return { status: response.status, body: await response.json(), sent, reports: sent.filter(s => s.url.endsWith('/report_error')) };
    } finally {
        globalThis.fetch = realFetch;
        delete g.Deno;
        delete g.EdgeRuntime;
    }
}

const desktop = { apikey: 'anon', Authorization: 'Bearer HNT-EXAMPLE-000000', 'x-client-intent': 'desktop-runtime' };

test('a broken request is answered 400 and raises no alert', async () => {
    for (const body of ['not json', '', '{"consume":', '[]', 'null']) {
        const result = await call(body);
        assert.equal(result.status, 400, body);
        assert.deepEqual(result.body, { error: 'Invalid request', secretsIssued: false });
        assert.equal(result.reports.length, 0);
    }
});

test('a real outage still alerts, unless the request is marked as a test', async () => {
    const outage = await call('{"consume":true}', desktop, true);
    assert.equal(outage.status, 503);
    assert.deepEqual(outage.reports.map(r => r.body.p_severity), ['error']);
    const marked = await call('{"consume":true}', { ...desktop, 'X-Hintio-Audit': '1' }, true);
    assert.equal(marked.status, 503);
    assert.deepEqual(marked.reports.map(r => r.body.p_severity), ['test']);
});

test('the test mark is passed on to managed-runtime, and only when it was sent', async () => {
    const mark = (sent: Sent[]) => sent.find(s => s.url.endsWith('/managed-runtime'))!.headers.get('x-hintio-audit');
    assert.equal(mark((await call('{}', { ...desktop, 'X-Hintio-Audit': '1' })).sent), '1');
    assert.equal(mark((await call('{}', desktop)).sent), null);
});
