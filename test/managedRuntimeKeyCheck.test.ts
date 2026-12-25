import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import ts from 'typescript';

const migration = (file: string) =>
    readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8')
        .split('\n')
        .filter(line => !/pg_cron|cron\.schedule/.test(line))
        .join('\n');
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

// Legacy objects that predate the migrations folder, copied from the live definitions.
const resolveSecrets = `create or replace function public.resolve_provider_secrets(access_token text) returns table(token_id uuid, provider_mode text,
        gemini_api_key text, groq_api_key text, azure_api_key text, azure_endpoint text, azure_deployment text, cloud_token text,
        expires_at timestamptz, metadata jsonb, max_interviews integer, interviews_used integer)
    language sql security definer set search_path to '' as $f$
        select t.id, s.provider_mode, s.gemini_api_key, s.groq_api_key, s.azure_api_key, s.azure_endpoint, s.azure_deployment, s.cloud_token,
            t.expires_at, s.metadata, t.max_interviews, t.interviews_used
        from public.access_tokens t join public.provider_secrets s on s.token_id = t.id
        where t.token_hash = encode(extensions.digest(convert_to(access_token, 'UTF8'), 'sha256'), 'hex')
          and t.is_active = true and t.status = 'active' and t.expires_at > now() and t.interviews_used < t.max_interviews
        limit 1; $f$;`;
const legacy = `create role anon; create role authenticated; create role service_role bypassrls;
    create schema extensions; create extension pgcrypto with schema extensions;
    grant usage on schema extensions to service_role;
    create schema auth; create table auth.users (id uuid primary key, email text, is_anonymous boolean default false);
    create table public.access_tokens (id uuid primary key default gen_random_uuid(), token_hash text unique, label text, is_active boolean,
        expires_at timestamptz, max_interviews int, interviews_used int, sold_to text, sold_price_inr int, status text, updated_at timestamptz);
    create table public.provider_secrets (token_id uuid unique, provider_mode text, metadata jsonb, gemini_api_key text, groq_api_key text,
        azure_api_key text, azure_endpoint text, azure_deployment text, cloud_token text, updated_at timestamptz default now());
    create table public.trial_key_claims (user_id uuid primary key, token_id uuid, key_value text);
    create table public.licenses (id uuid primary key default gen_random_uuid(), user_id uuid, email text not null, license_key text unique not null,
        plan text default 'pro' check (plan in ('pro','monthly','yearly')), status text default 'active', razorpay_payment_id text,
        razorpay_subscription_id text, created_at timestamptz default now());
    create table public.access_token_rate_limits (identifier text primary key, window_started_at timestamptz, attempts int, updated_at timestamptz);
    create function public.claim_three_usage_trial_key() returns jsonb language sql as 'select null::jsonb';
    create schema hintio_private; create function hintio_private.claim_three_usage_trial_key() returns jsonb language sql as 'select null::jsonb';
    ${resolveSecrets}
    create function public.enforce_access_token_rate_limit(p_identifier text, p_max_attempts integer default 12, p_window_seconds integer default 300)
    returns boolean language plpgsql security definer set search_path = '' as $$
    declare current_attempts integer; current_window timestamptz;
    begin
        if p_identifier is null or length(trim(p_identifier)) = 0 or length(p_identifier) > 256
           or p_max_attempts not between 1 and 1000 or p_window_seconds not between 1 and 86400 then return false; end if;
        current_window := now() - make_interval(secs => p_window_seconds);
        insert into public.access_token_rate_limits (identifier, window_started_at, attempts, updated_at) values (p_identifier, now(), 1, now())
        on conflict (identifier) do update set
            attempts = case when public.access_token_rate_limits.window_started_at < current_window then 1 else public.access_token_rate_limits.attempts + 1 end,
            window_started_at = case when public.access_token_rate_limits.window_started_at < current_window then now() else public.access_token_rate_limits.window_started_at end,
            updated_at = now()
        returning attempts into current_attempts;
        return current_attempts <= p_max_attempts;
    end; $$;
    revoke all on function public.resolve_provider_secrets(text) from public;
    revoke all on function public.enforce_access_token_rate_limit(text, integer, integer) from public;
    grant execute on function public.resolve_provider_secrets(text) to service_role;
    grant execute on function public.enforce_access_token_rate_limit(text, integer, integer) to service_role;
    grant select, insert, update, delete on public.access_tokens, public.provider_secrets, public.access_token_rate_limits to service_role;`;

const IP = '203.0.113.7';
const ipCounter = `gateway-auth-ip:${sha(IP)}`;
const keyCounter = (key: string) => `gateway-auth:${sha(key)}`;
const SECRET = 'gsk_';

type Check = {
    status: string;
    failed_step?: string;
    expires_at?: string | null;
    max_interviews?: number | null;
    interviews_used?: number | null;
    speech_ready?: boolean;
};
type Call = { data: any; error: { message: string } | null };

// One database for the whole file: PGlite is heavy.
let db: PGlite;
let notices: string[] = [];
let trips: string[] = [];

// Every gateway call runs as the service role, like the real one, in its own transaction. Values come
// back as JSON written by Postgres, which is also how PostgREST builds its answers.
async function service(name: string, sql: string, values: unknown[]): Promise<Call> {
    trips.push(name);
    await db.exec('set role service_role');
    try {
        const { rows } = await db.query<{ r: string | null }>(sql, values, { onNotice: notice => notices.push(JSON.stringify(notice)) });
        return { data: rows[0]?.r ? JSON.parse(rows[0].r) : null, error: null };
    } catch (error) {
        return { data: null, error: { message: String(error) } };
    } finally {
        await db.exec('reset role');
    }
}
const rpc = (name: string, args: Record<string, unknown>) => {
    const named = Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(', ');
    return service(
        name,
        name === 'resolve_provider_secrets' ? `select json_agg(t)::text as r from public.${name}(${named}) t` : `select to_json(public.${name}(${named}))::text as r`,
        Object.values(args)
    );
};

async function reset() {
    await db.exec(`reset role; delete from public.managed_runtime_sessions; delete from public.provider_secrets;
        delete from public.access_tokens; delete from public.access_token_rate_limits;`);
    notices = [];
    trips = [];
}
type Row = { mode?: string; own?: string | null; metadata?: object; expires?: string; max?: number; used?: number; active?: boolean; status?: string };
async function addKey(key: string, row: Row = {}) {
    const id = randomUUID();
    await db.query(
        `insert into public.access_tokens (id, token_hash, is_active, expires_at, max_interviews, interviews_used, status)
         values ($1, $2, $3, ${row.expires ?? `now() + interval '30 days'`}, $4, $5, $6)`,
        [id, sha(key), row.active ?? true, row.max ?? 3, row.used ?? 1, row.status ?? 'active']
    );
    await db.query('insert into public.provider_secrets (token_id, provider_mode, metadata, groq_api_key) values ($1, $2, $3, $4)', [
        id,
        row.mode ?? 'managed',
        row.metadata ?? { plan_type: 'paid_monthly' },
        row.own ?? null,
    ]);
    return id;
}
const addCompanyKey = (key: string | null = SECRET + 'company', mode = 'managed', issuedFor = 'free_download') =>
    db.query('insert into public.provider_secrets (token_id, provider_mode, metadata, groq_api_key) values (gen_random_uuid(), $1, $2, $3)', [
        mode,
        { issued_for: issuedFor },
        key,
    ]);
const counters = async () =>
    Object.fromEntries(
        (await db.query<{ identifier: string; attempts: number }>('select identifier, attempts from public.access_token_rate_limits order by 1')).rows.map(r => [
            r.identifier,
            r.attempts,
        ])
    );
const setCounter = (identifier: string, attempts: number) =>
    db.query('insert into public.access_token_rate_limits values ($1, now(), $2, now())', [identifier, attempts]);
const used = async (id: string) =>
    (await db.query<{ n: number }>('select interviews_used as n from public.access_tokens where id = $1', [id])).rows[0].n;

const newCheck = (key: string, env = false) =>
    rpc('managed_runtime_key_check', { p_ip_hash: sha(IP), p_key_hash: sha(key), p_access_token: key, p_has_speech_key: env });

// What the gateway did before: separate calls, with the key format checked in JavaScript.
async function oldCheck(key: string, env = false): Promise<Check> {
    const limit = async (id: string, n: number, seconds: number) =>
        (await rpc('enforce_access_token_rate_limit', { p_identifier: id, p_max_attempts: n, p_window_seconds: seconds })).data === true;
    if (!(await limit(ipCounter, 45, 60)) || !(await limit(keyCounter(key), 12, 300))) return { status: 'limited' };
    if (!/^[A-Za-z0-9_-]{6,256}$/.test(key) || key.startsWith('HGW-')) return { status: 'malformed' };
    const row = (await rpc('resolve_provider_secrets', { access_token: key })).data?.[0];
    let speech = env ? 'env' : row?.provider_mode === 'managed' && row.groq_api_key ? String(row.groq_api_key) : '';
    if (!speech)
        speech =
            (
                await service(
                    'provider_secrets',
                    `select to_json(p.groq_api_key)::text as r from public.provider_secrets p where p.provider_mode = 'managed'
                     and p.metadata->>'issued_for' = 'free_download' and p.groq_api_key is not null and p.groq_api_key <> ''
                     order by p.updated_at desc limit 1`,
                    []
                )
            ).data || '';
    return {
        status: row ? 'ok' : 'no_row',
        expires_at: row?.expires_at ?? null,
        max_interviews: row?.max_interviews ?? null,
        interviews_used: row?.interviews_used ?? null,
        speech_ready: !!speech,
    };
}
async function sameAsBefore(key: string, env: boolean, label: string, preset: Record<string, number> = {}) {
    const run = async (check: () => Promise<Check>) => {
        await db.exec('delete from public.access_token_rate_limits');
        for (const [identifier, attempts] of Object.entries(preset)) await setCounter(identifier, attempts);
        return { result: await check(), counters: await counters() };
    };
    const before = await run(() => oldCheck(key, env));
    const now = await run(async () => {
        const { data, error } = await newCheck(key, env);
        assert.equal(error, null, label);
        return data;
    });
    assert.deepEqual(now, before, label);
    return now.result;
}

// The real gateway file, run against this database. Only the Supabase client and the alert sender are replaced.
type Alerted = { severity: string; code: string };
function gateway(env: Record<string, string> = {}) {
    const file = new URL('../supabase/functions/managed-runtime/index.ts', import.meta.url);
    const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const alerts: Alerted[] = [];
    const real = createRequire(file);
    const load = (name: string) => {
        if (name.startsWith('npm:@supabase/supabase-js')) return { createClient: () => ({ rpc }) };
        const module = real(name);
        return name.endsWith('/errorAlerts.ts')
            ? { ...module, reportError: async ({ severity, code }: Alerted) => void alerts.push({ severity, code }) }
            : module;
    };
    const vars: Record<string, string> = { SUPABASE_SERVICE_ROLE_KEY: 'test-only', OPENAI_API_KEY: 'test-only', ...env };
    let handler!: (req: Request) => Promise<Response>;
    const deno = { env: { get: (name: string) => vars[name] }, serve: (h: typeof handler) => void (handler = h) };
    new Function('require', 'exports', 'Deno', js)(load, {}, deno);
    return async (operation: string, key: string, requestId?: string) => {
        alerts.length = 0;
        trips = [];
        const response = await handler(
            new Request('https://gateway.invalid', {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'cf-connecting-ip': IP },
                body: JSON.stringify({ operation, requestId }),
            })
        );
        return { status: response.status, body: await response.json(), alerts: [...alerts], trips: [...trips] };
    };
}

before(async () => {
    db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(legacy);
    for (const file of [
        '20261110173844_paid_license_lifecycle.sql',
        '20261110174747_paid_billing_status_guards.sql',
        '20261112002307_managed_runtime_sessions.sql',
        '20261112151043_guard_trial_claims_by_network_and_device.sql',
        '20261123115453_product_analytics.sql',
        '20261127120000_per_user_analytics.sql',
        '20261203120000_fifteen_day_pass.sql',
        '20261214000000_revoke_all_trial_keys.sql',
        '20261214080341_holiday_offer_and_trials.sql',
        '20261225190000_managed_runtime_key_check.sql',
    ])
        await db.exec(migration(file));
});
beforeEach(reset);
after(() => db?.close());

test('every kind of key gets the same answer and the same counts as the separate calls', async () => {
    const long = 'k'.repeat(256);
    const micro = `date_trunc('day', now()) + interval '30 days 1.234567 seconds'`;
    await addKey('SKI-VALID');
    await addKey('SKI-MICRO', { expires: micro, max: 2147483647, used: 0 });
    await addKey('SKI-MILLI', { expires: `date_trunc('day', now()) + interval '30 days 0.120 seconds'` });
    await addKey('SKI-SECOND', { expires: `date_trunc('day', now()) + interval '30 days'` });
    await addKey('SKI-EXPIRED', { expires: `now() - interval '1 second'` });
    await addKey('SKI-REVOKED', { active: false });
    await addKey('SKI-BLOCKED', { status: 'blocked' });
    await addKey('SKI-USED-UP', { used: 3 });
    await addKey('SKI-OWN-MANAGED', { own: SECRET + 'row' });
    await addKey('SKI-OWN-EMPTY', { own: '' });
    await addKey('SKI-CUSTOMER', { mode: 'byok', own: SECRET + 'customer' });
    await addKey('SKI-USED-UP-OWN', { used: 3, own: SECRET + 'row' });
    // These exist in the database, so only the format rule can refuse them.
    const odd = ['12345', '123456', long, long + 'k', 'SKI-VALID\n', '\nSKI-VALID', 'SKI-VALID\r\n', 'SKI-VA\nLID', 'SKI VALID', 'SKI-VALÍD', 'SKI.VALID', '_-_-_-'];
    for (const key of [...odd, 'HGW-' + 'a'.repeat(64), 'HGW-abc', 'hgw-abc']) await addKey(key);
    const expected: Record<string, string> = {
        'SKI-VALID': 'ok', 'SKI-MICRO': 'ok', 'SKI-MILLI': 'ok', 'SKI-SECOND': 'ok', 'SKI-OWN-MANAGED': 'ok', 'SKI-OWN-EMPTY': 'ok', 'SKI-CUSTOMER': 'ok',
        'SKI-UNKNOWN': 'no_row', 'SKI-EXPIRED': 'no_row', 'SKI-REVOKED': 'no_row', 'SKI-BLOCKED': 'no_row', 'SKI-USED-UP': 'no_row', 'SKI-USED-UP-OWN': 'no_row',
        '12345': 'malformed', '123456': 'ok', [long]: 'ok', [long + 'k']: 'malformed', '': 'malformed', '_-_-_-': 'ok',
        'SKI-VALID\n': 'malformed', '\nSKI-VALID': 'malformed', 'SKI-VALID\r\n': 'malformed', 'SKI-VA\nLID': 'malformed',
        'SKI VALID': 'malformed', 'SKI-VALÍD': 'malformed', 'SKI.VALID': 'malformed',
        ['HGW-' + 'a'.repeat(64)]: 'malformed', 'HGW-abc': 'malformed', 'hgw-abc': 'ok',
    };
    for (const company of [false, true]) {
        if (company) await addCompanyKey();
        for (const env of [false, true])
            for (const [key, status] of Object.entries(expected)) {
                const label = `${JSON.stringify(key.slice(0, 20))} (${key.length}) env=${env} company=${company}`;
                assert.equal((await sameAsBefore(key, env, label)).status, status, label);
                assert.deepEqual(await counters(), { [ipCounter]: 1, [keyCounter(key)]: 1 }, label);
            }
    }
});

test('each limit stops at the same attempt, and the network limit leaves the key counter alone', async () => {
    await addKey('SKI-VALID');
    const key = keyCounter('SKI-VALID');
    assert.equal((await sameAsBefore('SKI-VALID', true, 'last allowed', { [ipCounter]: 44, [key]: 11 })).status, 'ok');
    assert.equal((await sameAsBefore('SKI-VALID', true, 'network', { [ipCounter]: 45, [key]: 4 })).status, 'limited');
    assert.deepEqual(await counters(), { [ipCounter]: 46, [key]: 4 });
    assert.equal((await sameAsBefore('SKI-VALID', true, 'key', { [ipCounter]: 3, [key]: 12 })).status, 'limited');
    assert.deepEqual(await counters(), { [ipCounter]: 4, [key]: 13 });
    // The windows are the same length too: 60 s for the network, 300 s for the key.
    const age = (identifier: string, seconds: number) =>
        db.query(`update public.access_token_rate_limits set window_started_at = now() - make_interval(secs => $2) where identifier = $1`, [identifier, seconds]);
    for (const [identifier, seconds, max] of [[ipCounter, 60, 45], [key, 300, 12]] as const)
        for (const [offset, status] of [[-5, 'limited'], [5, 'ok']] as const) {
            await db.exec('delete from public.access_token_rate_limits');
            await setCounter(identifier, max);
            await age(identifier, seconds + offset);
            assert.equal((await newCheck('SKI-VALID', true)).data.status, status, `${identifier.slice(0, 15)} ${offset}`);
        }
});

test('the speech key rule is unchanged: environment, then the managed row, then a company key, never a customer key', async () => {
    await addKey('SKI-PLAIN');
    await addKey('SKI-OWN-MANAGED', { own: SECRET + 'row' });
    await addKey('SKI-CUSTOMER', { mode: 'byok', own: SECRET + 'customer' });
    await addKey('SKI-USED-UP', { used: 3 });
    // None of these is a usable company key.
    await addCompanyKey(SECRET + 'customer', 'byok');
    await addCompanyKey(SECRET + 'promo', 'managed', 'promo');
    await addCompanyKey('');
    await addCompanyKey(null);
    const ready = async (key: string, env = false) => (await sameAsBefore(key, env, `${key} env=${env}`)).speech_ready;
    for (const key of ['SKI-PLAIN', 'SKI-CUSTOMER', 'SKI-USED-UP', 'SKI-UNKNOWN']) {
        assert.equal(await ready(key), false, key);
        assert.equal(await ready(key, true), true, key);
    }
    assert.equal(await ready('SKI-OWN-MANAGED'), true);
    await addCompanyKey();
    for (const key of ['SKI-PLAIN', 'SKI-CUSTOMER', 'SKI-USED-UP', 'SKI-UNKNOWN']) assert.equal(await ready(key), true, key);
});

test('a database error after the limits keeps the counts, names the step and leaks nothing', async () => {
    const key = 'SKI-SECRET-TOKEN';
    await addKey(key, { own: null });
    await addCompanyKey();
    try {
        await db.exec(`create or replace function public.resolve_provider_secrets(access_token text) returns table(token_id uuid, provider_mode text,
            gemini_api_key text, groq_api_key text, azure_api_key text, azure_endpoint text, azure_deployment text, cloud_token text,
            expires_at timestamptz, metadata jsonb, max_interviews integer, interviews_used integer)
            language plpgsql security definer set search_path to '' as $f$ begin raise exception 'broken for %', access_token; end; $f$`);
        assert.deepEqual((await newCheck(key)).data, { status: 'failed', failed_step: 'access' });
        assert.deepEqual(await counters(), { [ipCounter]: 1, [keyCounter(key)]: 1 });
        const answer = await gateway()('session', key, randomUUID());
        assert.deepEqual([answer.status, answer.alerts], [503, [{ severity: 'critical', code: 'unavailable:access' }]]);
    } finally {
        await db.exec(resolveSecrets);
    }
    try {
        await db.exec('revoke select on public.provider_secrets from service_role');
        assert.deepEqual((await newCheck(key)).data, { status: 'failed', failed_step: 'configuration' });
        assert.deepEqual(await counters(), { [ipCounter]: 3, [keyCounter(key)]: 3 });
        const answer = await gateway()('status', key);
        assert.deepEqual([answer.status, answer.alerts], [503, [{ severity: 'critical', code: 'unavailable:configuration' }]]);
    } finally {
        await db.exec('grant select on public.provider_secrets to service_role');
    }
    assert.equal(notices.length, 4, 'each failure leaves one warning in the database log');
    assert.doesNotMatch(notices.join('\n'), /SECRET-TOKEN|gsk_/);
});

test('no key or token is ever in the returned value', async () => {
    const keys = ['SKI-SECRET-TOKEN', 'SKI-SECRET-CUSTOMER', 'SKI-SECRET-UNKNOWN', 'SKI SECRET MALFORMED'];
    await addKey(keys[0], { own: SECRET + 'row' });
    await addKey(keys[1], { mode: 'byok', own: SECRET + 'customer' });
    await addCompanyKey();
    for (const key of keys) {
        const { data } = await newCheck(key);
        assert.doesNotMatch(JSON.stringify(data), /SECRET|gsk_/);
        if (data.status !== 'malformed')
            assert.deepEqual(Object.keys(data).sort(), ['expires_at', 'interviews_used', 'max_interviews', 'speech_ready', 'status']);
    }
    assert.deepEqual(notices, []);
});

test('only the service role can run the check, with its own rights, and bad hashes are refused', async () => {
    const signature = 'public.managed_runtime_key_check(text, text, text, boolean)';
    for (const [role, allowed] of [['anon', false], ['authenticated', false], ['service_role', true]] as const) {
        const { rows } = await db.query<{ ok: boolean }>(`select has_function_privilege($1, '${signature}', 'execute') as ok`, [role]);
        assert.equal(rows[0].ok, allowed, role);
    }
    const { rows } = await db.query<{ definer: boolean }>(`select prosecdef as definer from pg_proc where oid = '${signature}'::regprocedure`);
    assert.equal(rows[0].definer, false);
    await db.exec('set role anon');
    await assert.rejects(db.query(`select public.managed_runtime_key_check($1, $1, 'SKI-VALID', true)`, [sha('x')]), /permission denied/);
    await db.exec('reset role');
    for (const [ip, key] of [['not-a-hash', sha('x')], [sha('x'), 'not-a-hash'], [null, sha('x')], [sha('x'), null]])
        assert.match(
            (await rpc('managed_runtime_key_check', { p_ip_hash: ip, p_key_hash: key, p_access_token: 'SKI-VALID', p_has_speech_key: true })).error?.message ?? '',
            /Invalid gateway request/
        );
    assert.deepEqual(await counters(), {});
});

test('gateway: status takes one trip, a session two, and refusals answer as before', async () => {
    await addKey('SKI-VALID', { expires: `'2099-01-02 03:04:05.678901+00'`, max: 5, used: 2 });
    const call = gateway();
    const check = ['managed_runtime_key_check'];

    let answer = await call('status', 'SKI-VALID');
    assert.deepEqual([answer.status, answer.trips], [503, check]);
    assert.deepEqual(answer.body, { error: 'Managed service unavailable. No session credit consumed.' });
    assert.deepEqual(answer.alerts, [{ severity: 'critical', code: 'no_provider_keys' }]);
    await addCompanyKey();

    answer = await call('status', 'SKI-VALID');
    assert.deepEqual([answer.status, answer.trips, answer.alerts], [200, check, []]);
    assert.deepEqual(answer.body, {
        success: true,
        data: {
            providerMode: 'managed',
            llmProvider: 'openai',
            providerConfiguration: {
                openaiConfigured: true,
                groqConfigured: true,
                openaiCredentialSource: 'OPENAI_API_KEY',
                groqCredentialSource: 'legacy-managed-configuration',
            },
            openaiModel: 'gpt-6-luna',
            expiresAt: '2099-01-02T03:04:05.678901+00:00',
            maxInterviews: 5,
            interviewsUsed: 2,
            interviewsRemaining: 3,
            secretsIssued: false,
        },
    });

    answer = await call('session', 'SKI-VALID', randomUUID());
    assert.deepEqual([answer.status, answer.trips, answer.alerts], [200, [...check, 'start_managed_runtime'], []]);
    assert.equal(answer.body.data.maxInterviews, 5);

    answer = await call('session', 'SKI-VALID', 'not-a-uuid');
    assert.deepEqual([answer.status, answer.body, answer.alerts, answer.trips], [400, { error: 'Invalid request ID' }, [{ severity: 'error', code: 'bad_request_id' }], check]);
    answer = await call('status', 'SKI-UNKNOWN');
    assert.deepEqual([answer.status, answer.body, answer.alerts], [403, { error: 'Invalid, expired or exhausted access' }, [{ severity: 'warning', code: 'key_refused' }]]);
    answer = await call('session', 'SKI-UNKNOWN', randomUUID());
    assert.deepEqual([answer.status, answer.body, answer.alerts], [403, { error: 'Invalid, expired or exhausted access' }, [{ severity: 'warning', code: 'session_refused' }]]);
    answer = await call('status', 'HGW-' + 'a'.repeat(64));
    assert.deepEqual([answer.status, answer.body, answer.alerts], [401, { error: 'Access denied' }, [{ severity: 'warning', code: 'key_malformed' }]]);
    await db.query('update public.access_token_rate_limits set attempts = 45 where identifier = $1', [ipCounter]);
    answer = await call('status', 'SKI-VALID');
    assert.deepEqual([answer.status, answer.body, answer.alerts, answer.trips], [429, { error: 'Too many attempts' }, [{ severity: 'warning', code: 'key_rate_limited' }], check]);
});

test('gateway: retrying the session that used the last credit still works and is counted once', async () => {
    const id = await addKey('SKI-TRIAL', { max: 3, used: 2, metadata: { plan_type: 'three_usage', issued_for: 'free_download' } });
    const call = gateway();
    const requestId = randomUUID();
    assert.equal((await call('session', 'SKI-TRIAL', requestId)).status, 503);
    assert.equal(await used(id), 2, 'no speech key anywhere: no credit used');

    await addCompanyKey();
    const first = await call('session', 'SKI-TRIAL', requestId);
    assert.deepEqual([first.status, first.body.data.maxInterviews, await used(id)], [200, 3, 3]);
    assert.equal((await newCheck('SKI-TRIAL')).data.status, 'no_row');
    const retry = await call('session', 'SKI-TRIAL', requestId);
    assert.deepEqual([retry.status, retry.body.data.maxInterviews, await used(id)], [200, 0, 3]);
    assert.equal(retry.body.data.gatewayToken, first.body.data.gatewayToken);
    assert.equal(retry.body.data.gatewayExpiresAt, first.body.data.gatewayExpiresAt);
    assert.equal((await call('session', 'SKI-TRIAL', randomUUID())).status, 403, 'a new session is refused');
    assert.equal(await used(id), 3);
});

test('gateway deployed before the migration: refused with 503, no credit used', async () => {
    const id = await addKey('SKI-VALID');
    try {
        await db.exec('alter function public.managed_runtime_key_check(text, text, text, boolean) rename to key_check_missing');
        const answer = await gateway({ GROQ_API_KEY: 'test-only' })('session', 'SKI-VALID', randomUUID());
        assert.deepEqual([answer.status, answer.body], [503, { error: 'Managed service temporarily unavailable' }]);
        assert.deepEqual(answer.alerts, [{ severity: 'critical', code: 'unavailable:limiter' }]);
        assert.equal(await used(id), 1);
    } finally {
        await db.exec('alter function public.key_check_missing(text, text, text, boolean) rename to managed_runtime_key_check');
    }
});
