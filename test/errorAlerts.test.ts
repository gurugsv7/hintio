import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { newDatabase } from './support/database';

const sql = readFileSync(new URL('../supabase/migrations/20261216090000_error_alerts.sql', import.meta.url), 'utf8');
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

// Stand-ins for what the live database already has: Telegram sending (owner_alerts.send), pg_net and pg_cron.
const live = `create role anon; create role authenticated; create role service_role;
    create table public.access_tokens (id uuid primary key, token_hash text, label text);
    create table public.licenses (id uuid primary key default gen_random_uuid(), access_token_id uuid, plan text, email text, created_at timestamp default now());
    create table public.managed_runtime_sessions (token_id uuid, session_hash text);
    create table public.sent (id serial primary key, message text);
    create schema owner_alerts;
    create function owner_alerts.send(message text) returns bigint language plpgsql as $$
        begin insert into public.sent (message) values (message); return 1; end $$;
    create schema net;
    create table net.requests (id bigserial primary key, url text);
    create table net._http_response (id bigint primary key, status_code int, timed_out boolean default false, error_msg text);
    create function net.http_get(url text, timeout_milliseconds int default 5000) returns bigint language sql as $$
        insert into net.requests (url) values (url) returning id $$;
    create function net.http_post(url text, body jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
        returns bigint language sql as $$ insert into net.requests (url) values (url) returning id $$;
    create schema cron;
    create table cron.job (jobid bigint, jobname text);
    create table cron.job_run_details (runid bigint, jobid bigint, status text, return_message text, end_time timestamptz default now());`;

async function database() {
    const db = await newDatabase();
    await db.exec(live);
    await db.exec(sql);
    const report = async (code: string, severity = 'error', extra: Record<string, string | null> = {}) => {
        const { rows } = await db.query<{ r: { recorded: boolean; notified: boolean } }>(
            `select public.report_error(p_source => $1, p_severity => $2, p_code => $3, p_title => $4, p_detail => $5,
                p_app_version => $6, p_key_hash => $7, p_session_hash => $8) as r`,
            [extra.source ?? 'gateway', severity, code, extra.title ?? 'OpenAI answer failed (429)', extra.detail ?? null, extra.version ?? null,
                extra.keyHash ?? null, extra.sessionHash ?? null]
        );
        return rows[0].r;
    };
    const sent = async () => (await db.query<{ message: string }>('select message from public.sent order by id')).rows.map(r => r.message);
    const clearSent = () => db.exec('delete from public.sent; delete from owner_alerts.pings;');
    return { db, report, sent, clearSent };
}

test('the first error alerts at once, repeats are grouped, and the 10th in a window alerts again', async () => {
    const { db, report, sent } = await database();
    assert.deepEqual(await report('openai_429', 'error', { detail: 'rate_limit_exceeded', version: '1.0.20' }), { recorded: true, notified: true });
    for (let i = 2; i <= 9; i++) assert.equal((await report('openai_429')).notified, false);
    assert.equal((await report('openai_429')).notified, true);
    const messages = await sent();
    assert.equal(messages.length, 2);
    assert.match(messages[0], /^🔴 Gateway · OpenAI answer failed \(429\)\napp 1\.0\.20\nrate_limit_exceeded\nNew: first time this has happened\ncode openai_429$/);
    assert.match(messages[1], /10 times since \d\d:\d\d IST · 10 since/);
    const events = await db.query<{ n: number; notified: number }>(
        `select count(*)::int as n, count(*) filter (where notified)::int as notified from owner_alerts.error_events`
    );
    assert.deepEqual(events.rows[0], { n: 10, notified: 2 });
});

test('after the window ends the next error alerts again and counts what the last alert did not show', async () => {
    const { db, report, sent } = await database();
    for (let i = 0; i < 4; i++) await report('openai_429');
    await db.exec(`update owner_alerts.error_groups set window_started_at = now() - interval '11 minutes'`);
    assert.equal((await report('openai_429')).notified, true);
    const messages = await sent();
    assert.equal(messages.length, 2);
    assert.match(messages[1], /Seen 5 times since/);
    assert.match(messages[1], /\(\+3 more after the last alert of the previous burst\)/);
});

test('critical errors re-alert after a minute, warnings only after an hour', async () => {
    const { db, report } = await database();
    await report('webhook_503', 'critical', { source: 'billing', title: 'Webhook failed' });
    await report('groq_rate_limited', 'warning', { title: 'Groq refused speech' });
    await db.exec(`update owner_alerts.error_groups set window_started_at = now() - interval '2 minutes'`);
    assert.equal((await report('webhook_503', 'critical', { source: 'billing', title: 'Webhook failed' })).notified, true);
    assert.equal((await report('groq_rate_limited', 'warning', { title: 'Groq refused speech' })).notified, false);
});

test('alerts name the paid customer behind a session or key; QA keys and test reports are stored but never sent', async () => {
    const { db, report, sent } = await database();
    const paid = randomUUID();
    const qa = randomUUID();
    await db.query(`insert into public.access_tokens values ($1, $2, 'paid'), ($3, $4, 'qa:audit-suite-2026-12-15')`, [paid, sha('paid-key'), qa, sha('qa-key')]);
    await db.query(`insert into public.licenses (access_token_id, plan, email) values ($1, 'holiday', 'buyer@example.com')`, [paid]);
    await db.query(`insert into public.managed_runtime_sessions values ($1, $2)`, [paid, 'a'.repeat(64)]);

    await report('openai_500', 'error', { sessionHash: 'a'.repeat(64) });
    assert.match((await sent())[0], new RegExp(`\\npaid holiday · buyer@example\\.com · key ${paid.slice(0, 8)}\\n`));

    assert.equal((await report('key_rejected', 'warning', { keyHash: sha('qa-key') })).notified, false);
    assert.equal((await report('audit_check', 'test', { source: 'desktop' })).notified, false);
    assert.equal((await sent()).length, 1);
    const stored = await db.query<{ severity: string; who: string }>(`select severity, who from owner_alerts.error_events where code in ('key_rejected', 'audit_check')`);
    assert.deepEqual(stored.rows.map(r => r.severity), ['test', 'test']);
    assert.match(stored.rows[0].who, /^qa · key /);
    const groups = await db.query(`select 1 from owner_alerts.error_groups where code in ('key_rejected', 'audit_check')`);
    assert.equal(groups.rows.length, 0);
});

test('at most 20 alerts a minute; the sweep sends the held ones once there is room', async () => {
    const { db, report, sent } = await database();
    for (let i = 0; i < 25; i++) await report(`burst_${i}`);
    assert.equal((await sent()).length, 20);
    await db.exec(`select owner_alerts.sweep()`);
    assert.equal((await sent()).length, 20, 'the cap still applies inside the same minute');
    await db.exec(`update owner_alerts.pings set at = now() - interval '2 minutes'`);
    await db.exec(`select owner_alerts.sweep()`);
    const messages = await sent();
    assert.equal(messages.length, 25);
    assert.match(messages[24], /code burst_24$/);
});

test('the sweep summarises a burst that ended with more errors than its last alert showed', async () => {
    const { db, report, sent, clearSent } = await database();
    for (let i = 0; i < 4; i++) await report('speech_failed', 'error', { title: 'Speech failed on every provider' });
    await clearSent();
    await db.exec(`select owner_alerts.sweep()`);
    assert.equal((await sent()).length, 0, 'nothing to say while the window is open');
    await db.exec(`update owner_alerts.error_groups set window_started_at = now() - interval '11 minutes'`);
    await db.exec(`select owner_alerts.sweep()`);
    const messages = await sent();
    assert.equal(messages.length, 1);
    assert.match(messages[0], /^↩️ Gateway · Speech failed on every provider\n3 more after the last alert: 4 times between/);
    await db.exec(`select owner_alerts.sweep()`);
    assert.equal((await sent()).length, 1, 'a summary goes out once');
});

test('muted errors are stored but not sent', async () => {
    const { db, report, sent } = await database();
    await report('noisy');
    await db.exec(`update owner_alerts.error_groups set muted_until = now() + interval '1 day', window_started_at = now() - interval '1 hour'`);
    assert.equal((await report('noisy')).notified, false);
    assert.equal((await sent()).length, 1);
});

test('malformed reports are refused', async () => {
    const { report } = await database();
    await assert.rejects(report('bad code with spaces'), /Invalid error report/);
    await assert.rejects(report('ok', 'fatal'), /Invalid error report/);
    await assert.rejects(report('ok', 'error', { source: 'Bad Source' }), /Invalid error report/);
});

test('the watchdog alerts after two missed health checks and says when the gateway is back', async () => {
    const { db, sent } = await database();
    const sweep = () => db.exec(`select owner_alerts.sweep()`);
    const answer = async (name: string, status: number | null, timedOut = false) =>
        db.query(
            `insert into net._http_response (id, status_code, timed_out) select request_id, $2, $3 from owner_alerts.probes where name = $1`,
            [name, status, timedOut]
        );
    await sweep();
    const requests = await db.query<{ url: string }>('select url from net.requests order by id');
    assert.deepEqual(requests.rows.map(r => r.url), ['https://vsybqtunyuanxspxhzue.supabase.co/functions/v1/managed-runtime', 'https://www.hintio.tech/']);

    await answer('gateway', 503);
    await answer('website', 200);
    await sweep();
    assert.equal((await sent()).length, 0, 'one miss is not an outage');
    await answer('gateway', null, true);
    await answer('website', 200);
    await sweep();
    let messages = await sent();
    assert.equal(messages.length, 1);
    assert.match(messages[0], /^🚨 Watchdog · Gateway \(answers and speech\) is not answering\nNo answer within 10 seconds\n/);

    await answer('gateway', 401);
    await answer('website', 200);
    await sweep();
    messages = await sent();
    assert.equal(messages.length, 2);
    assert.match(messages[1], /^✅ Gateway \(answers and speech\) is answering again \(down since \d\d:\d\d IST, about \d+ min\)$/);
});

test('failed scheduled database jobs are reported once', async () => {
    const { db, sent } = await database();
    await db.exec(`insert into cron.job values (1, 'hintio-product-analytics-retention')`);
    await db.exec(`insert into cron.job_run_details (runid, jobid, status) values (1, 1, 'succeeded')`);
    await db.exec(`select owner_alerts.sweep()`);
    await db.exec(`insert into cron.job_run_details (runid, jobid, status, return_message) values (2, 1, 'failed', 'relation does not exist')`);
    await db.exec(`select owner_alerts.sweep()`);
    await db.exec(`select owner_alerts.sweep()`);
    const messages = (await sent()).filter(m => m.includes('Scheduled job'));
    assert.equal(messages.length, 1);
    assert.match(messages[0], /^🔴 Database · Scheduled job failed: hintio-product-analytics-retention\nrelation does not exist\n/);
});

test('the daily summary counts yesterday by severity and lists the most frequent errors', async () => {
    const { db, sent, clearSent } = await database();
    const yesterday = `(date_trunc('day', now() at time zone 'Asia/Kolkata') - interval '12 hours') at time zone 'Asia/Kolkata'`;
    await db.exec(`insert into owner_alerts.error_events (at, fingerprint, source, code, severity, title, who)
        select ${yesterday}, 'gateway:groq_rate_limited', 'gateway', 'groq_rate_limited', 'warning', 'Groq refused speech', 'person ' || (g % 3)
        from generate_series(1, 6) g;
        insert into owner_alerts.error_events (at, fingerprint, source, code, severity, title)
        values (${yesterday}, 'billing:webhook_503', 'billing', 'webhook_503', 'critical', 'Webhook failed'),
               (${yesterday}, 'desktop:audit', 'desktop', 'audit', 'test', 'Audit check'),
               (now(), 'gateway:today', 'gateway', 'today', 'error', 'Today');`);
    await clearSent();
    await db.exec(`select owner_alerts.daily_digest()`);
    const [message] = await sent();
    assert.match(message, /^📊 Errors on \d+ \w+ \(IST\): 7\n🚨 1 critical · 🔴 0 errors · 🟠 6 warnings\n\n/);
    assert.match(message, /• Gateway · Groq refused speech — 6 \(3 people\)\n• Payments · Webhook failed — 1\n/);
    assert.match(message, /Busiest hour: 12:00 \(7\)$/);

    await db.exec(`delete from owner_alerts.error_events`);
    await clearSent();
    await db.exec(`select owner_alerts.daily_digest()`);
    assert.match((await sent())[0], /^📊 \d+ \w+ \(IST\): no errors 🎉$/);
});

test('only the service role can report, and nothing in owner_alerts is reachable from the API roles', async () => {
    const { db } = await database();
    const can = async (role: string) =>
        (await db.query<{ ok: boolean }>(
            `select has_function_privilege($1, 'public.report_error(text, text, text, text, text, text, jsonb, text, text, text)', 'execute') as ok`,
            [role]
        )).rows[0].ok;
    assert.equal(await can('service_role'), true);
    assert.equal(await can('anon'), false);
    assert.equal(await can('authenticated'), false);
    const schema = await db.query<{ ok: boolean }>(`select has_schema_privilege('anon', 'owner_alerts', 'usage') as ok`);
    assert.equal(schema.rows[0].ok, false);
});
