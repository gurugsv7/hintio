import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const migration = (file: string) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8');
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

// Legacy objects that predate the migrations folder, copied from the live definitions.
const legacy = `create role anon; create role authenticated; create role service_role;
    create schema extensions; create extension pgcrypto with schema extensions;
    create schema auth; create table auth.users (id uuid primary key, email text, is_anonymous boolean default false);
    create table public.access_tokens (id uuid primary key default gen_random_uuid(), token_hash text unique, label text, is_active boolean,
        expires_at timestamptz, max_interviews int, interviews_used int, sold_to text, sold_price_inr int, status text, updated_at timestamptz);
    create table public.provider_secrets (token_id uuid unique, provider_mode text, metadata jsonb, groq_api_key text, updated_at timestamptz);
    create table public.access_token_rate_limits (identifier text primary key, window_started_at timestamptz, attempts int, updated_at timestamptz);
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
    end; $$;`;

async function database() {
    const db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(legacy);
    for (const file of [
        '20261112002307_managed_runtime_sessions.sql',
        '20261112003417_managed_runtime_daily_budget.sql',
        '20261203120000_fifteen_day_pass.sql',
        '20261214150000_managed_runtime_gate.sql',
    ])
        await db.exec(migration(file));

    // One paid license with a live session, plus the company's managed speech keys.
    const token = randomUUID();
    await db.query(
        `insert into public.access_tokens (id, token_hash, is_active, expires_at, max_interviews, interviews_used, status)
         values ($1, $2, true, now() + interval '30 days', 100, 1, 'active')`,
        [token, sha('license')]
    );
    await db.query(`insert into public.provider_secrets (token_id, provider_mode, metadata) values ($1, 'managed', '{"plan_type":"paid_monthly"}')`, [token]);
    await db.exec(`insert into public.provider_secrets (token_id, provider_mode, metadata, groq_api_key, updated_at) values
        (gen_random_uuid(), 'managed', '{"issued_for":"free_download"}', 'gsk_old', now() - interval '2 days'),
        (gen_random_uuid(), 'managed', '{"issued_for":"free_download"}', 'gsk_new', now() - interval '1 day'),
        (gen_random_uuid(), 'byok', '{"issued_for":"free_download"}', 'gsk_customer', now())`);
    const session = 'a'.repeat(64);
    await db.query(`insert into public.managed_runtime_sessions (id, token_id, session_hash, expires_at) values ($1, $2, $3, now() + interval '1 hour')`, [
        randomUUID(),
        token,
        session,
    ]);

    const ip = 'f'.repeat(64);
    const gate = async (operation: string, sessionHash: string | null = session, needKey = false) => {
        const { rows } = await db.query<{ result: { status: string; speech_key?: string | null } }>(
            'select public.managed_runtime_gate($1, $2, $3, $4) as result',
            [ip, sessionHash, operation, needKey]
        );
        return rows[0].result;
    };
    const attempts = async (identifier: string) => {
        const { rows } = await db.query<{ attempts: number }>('select attempts from public.access_token_rate_limits where identifier = $1', [identifier]);
        return rows[0]?.attempts ?? 0;
    };
    const setAttempts = (identifier: string, value: number) =>
        db.query(
            `insert into public.access_token_rate_limits values ($1, now(), $2, now())
             on conflict (identifier) do update set attempts = $2, window_started_at = now()`,
            [identifier, value]
        );
    return { db, token, session, ip, gate, attempts, setAttempts };
}

test('one gate call runs every in-session check and counts each limit once', async () => {
    const { db, token, ip, gate, attempts } = await database();
    assert.deepEqual(await gate('chat'), { status: 'ok', speech_key: null });
    assert.equal(await attempts(`gateway-session-ip:${ip}`), 1);
    assert.equal(await attempts(`gateway-total:${token}`), 1);
    assert.equal(await attempts(`gateway-day:${token}`), 1);
    assert.equal(await attempts(`gateway-chat:${token}`), 1);
    assert.equal(await attempts(`gateway-transcribe:${token}`), 0);

    // The newest company key comes back only for a transcription that asks for it, never a customer's key.
    assert.deepEqual(await gate('transcribe', undefined, true), { status: 'ok', speech_key: 'gsk_new' });
    assert.deepEqual(await gate('transcribe'), { status: 'ok', speech_key: null });
    assert.deepEqual(await gate('chat', undefined, true), { status: 'ok', speech_key: null });
    assert.equal(await attempts(`gateway-transcribe:${token}`), 2);
    assert.equal(await attempts(`gateway-total:${token}`), 4);
    await db.close();
});

test('a missing or expired session stops after the IP limit, without touching license counters', async () => {
    const { db, token, ip, gate, attempts } = await database();
    assert.deepEqual(await gate('chat', null), { status: 'no_session' });
    assert.deepEqual(await gate('chat', 'b'.repeat(64)), { status: 'expired' });
    assert.equal(await attempts(`gateway-session-ip:${ip}`), 2);
    assert.equal(await attempts(`gateway-total:${token}`), 0);
    assert.equal(await attempts(`gateway-day:${token}`), 0);
    await db.close();
});

test('close ends the session in the same trip and skips the usage limits', async () => {
    const { db, token, gate, attempts } = await database();
    assert.deepEqual(await gate('close'), { status: 'closed' });
    assert.equal(await attempts(`gateway-total:${token}`), 0);
    assert.deepEqual(await gate('chat'), { status: 'expired' });
    await db.close();
});

test('limits stop at the first one reached and leave the later counters alone', async () => {
    const { db, token, ip, gate, attempts, setAttempts } = await database();
    await setAttempts(`gateway-session-ip:${ip}`, 300);
    assert.deepEqual(await gate('chat'), { status: 'ip_limited' });
    assert.equal(await attempts(`gateway-total:${token}`), 0);
    await setAttempts(`gateway-session-ip:${ip}`, 0);

    await setAttempts(`gateway-total:${token}`, 180);
    assert.deepEqual(await gate('chat'), { status: 'limited' });
    assert.equal(await attempts(`gateway-day:${token}`), 0, 'daily limit not counted after the per-minute limit fails');
    await setAttempts(`gateway-total:${token}`, 0);

    await setAttempts(`gateway-day:${token}`, 10000);
    assert.deepEqual(await gate('chat'), { status: 'limited' });
    assert.equal(await attempts(`gateway-chat:${token}`), 0);
    await setAttempts(`gateway-day:${token}`, 0);

    for (let n = 1; n <= 40; n++) assert.equal((await gate('chat')).status, 'ok', `chat ${n}`);
    assert.deepEqual(await gate('chat'), { status: 'limited' }, '41st chat in a minute');
    assert.equal((await gate('transcribe')).status, 'ok', 'transcription has its own per-minute limit');
    await db.close();
});

test('paid sessions are still renewed while in use', async () => {
    const { db, session, gate } = await database();
    await db.query(`update public.managed_runtime_sessions set expires_at = now() + interval '5 minutes' where session_hash = $1`, [session]);
    assert.equal((await gate('chat')).status, 'ok');
    const { rows } = await db.query<{ hours: number }>(
        `select extract(epoch from expires_at - now()) / 3600 as hours from public.managed_runtime_sessions where session_hash = $1`,
        [session]
    );
    assert.ok(Number(rows[0].hours) > 7.9, `session renewed to ${rows[0].hours} hours`);
    await db.close();
});

test('only the service role can run the gate, and bad input is refused', async () => {
    const { db, gate } = await database();
    const signature = 'public.managed_runtime_gate(text, text, text, boolean)';
    for (const [role, allowed] of [['anon', false], ['authenticated', false], ['service_role', true]] as const) {
        const { rows } = await db.query<{ ok: boolean }>(`select has_function_privilege($1, '${signature}', 'execute') as ok`, [role]);
        assert.equal(rows[0].ok, allowed, role);
    }
    await assert.rejects(gate('status'), /Invalid gateway request/);
    await assert.rejects(gate('chat', 'not-a-hash'), /Invalid gateway request/);
    await db.close();
});
