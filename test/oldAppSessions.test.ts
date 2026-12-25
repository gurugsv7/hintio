import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as errorAlerts from '../supabase/functions/_shared/errorAlerts.ts';

// Runs the real function with a stand-in for Deno, the database and the network.
async function call(body: object, headers: Record<string, string> = {}) {
    const fetched: string[] = [];
    const database: string[] = [];
    let handler!: (req: Request) => Promise<Response>;
    const g = globalThis as unknown as { Deno?: unknown };
    const realFetch = globalThis.fetch;
    const env: Record<string, string> = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' };
    g.Deno = { env: { get: (name: string) => env[name] }, serve: (h: typeof handler) => (handler = h) };
    globalThis.fetch = (async (url: string) => {
        fetched.push(String(url).split('/').pop()!);
        return Response.json({ data: { providerMode: 'managed', interviewsRemaining: 2 } });
    }) as typeof fetch;
    try {
        const source = readFileSync(new URL('../supabase/functions/resolve-provider-secrets/index.ts', import.meta.url), 'utf8');
        const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
        const createClient = () => ({
            rpc: async (name: string) => {
                database.push(name);
                return { data: name === 'enforce_access_token_rate_limit' ? true : null };
            },
        });
        new Function('require', 'exports', outputText)(
            (name: string) => (name === '../_shared/errorAlerts.ts' ? errorAlerts : { createClient, TrialCredentialError: class extends Error {} }),
            {}
        );
        const response = await handler(
            new Request('https://x/resolve-provider-secrets', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', apikey: 'anon', Authorization: 'Bearer DEMO-ACCESS-KEY', 'x-client-intent': 'desktop-runtime', ...headers },
                body: JSON.stringify(body),
            })
        );
        return { status: response.status, body: await response.json(), fetched, database };
    } finally {
        globalThis.fetch = realFetch;
        delete g.Deno;
    }
}

test('starting a session from an old app asks for an update and uses no session credit', async () => {
    const result = await call({ consume: true });
    assert.equal(result.status, 426);
    assert.equal(result.body.code, 'UPDATE_REQUIRED');
    assert.deepEqual(result.database, []);
    assert.deepEqual(result.fetched, []);
});

test('an old app can still check its access key', async () => {
    const result = await call({ consume: false });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.interviewsRemaining, 2);
    assert.deepEqual(result.fetched, ['managed-runtime']);
});

test('a request without the app headers is still refused', async () => {
    assert.equal((await call({ consume: true }, { apikey: 'other' })).status, 401);
    assert.equal((await call({ consume: true }, { 'x-client-intent': 'other' })).status, 403);
});
