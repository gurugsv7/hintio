import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { createBillingService, TERMS } from '../supabase/functions/_shared/billing';
import { holidayEnds } from '../src/lib/holiday';

test('the website and the server end the offer at the same moment', () => {
    assert.equal(Date.parse(TERMS.holidayEnds), holidayEnds);
});

function checkout(now: number) {
    const orders: any[] = [];
    const service = createBillingService({
        now: () => now,
        env: name => ({ RAZORPAY_KEY_ID: 'rzp_live_fake', RAZORPAY_KEY_SECRET: 'secret' })[name],
        admin: {
            auth: { getUser: async () => ({ data: { user: { id: randomUUID(), email: 'qa@hintio.invalid' } } }) },
            rpc: async () => ({ data: true }),
        },
        fetcher: (async (_url: string, init: RequestInit) => {
            const body = JSON.parse(String(init.body));
            orders.push(body);
            return new Response(JSON.stringify({ id: 'order_1', amount: body.amount, currency: body.currency }));
        }) as typeof fetch,
    });
    const run = () =>
        service.checkout(
            new Request('https://x.invalid/create-razorpay-checkout', {
                method: 'POST',
                headers: { authorization: 'Bearer jwt' },
                body: JSON.stringify({ plan: 'holiday' }),
            })
        );
    return { run, orders };
}

test('holiday checkout charges one month once, and closes when the offer ends', async () => {
    const open = checkout(holidayEnds - 1000);
    const response = await open.run();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).mode, 'order');
    assert.equal(open.orders[0].amount, 204900);
    assert.equal(open.orders[0].notes.plan_type, 'holiday');

    const closed = checkout(holidayEnds + 1000);
    assert.equal((await closed.run()).status, 410);
    assert.equal(closed.orders.length, 0);
});

const migration = (file: string) =>
    readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8')
        .split('\n')
        .filter(line => !/pg_cron|cron\.schedule/.test(line))
        .join('\n');

async function database() {
    const db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(`create role anon; create role authenticated; create role service_role;
        create schema extensions; create extension pgcrypto with schema extensions;
        create schema auth; create table auth.users (id uuid primary key, email text, is_anonymous boolean default false);
        create table public.access_tokens (id uuid primary key default gen_random_uuid(), token_hash text unique, label text, is_active boolean,
            expires_at timestamptz, max_interviews int, interviews_used int, sold_to text, sold_price_inr int, status text, updated_at timestamptz);
        create table public.provider_secrets (token_id uuid unique, provider_mode text, metadata jsonb);
        create table public.trial_key_claims (user_id uuid primary key, token_id uuid, key_value text);
        create table public.licenses (id uuid primary key default gen_random_uuid(), user_id uuid, email text not null, license_key text unique not null,
            plan text default 'pro' check (plan in ('pro','monthly','yearly')), status text default 'active', razorpay_payment_id text,
            razorpay_subscription_id text, created_at timestamptz default now());
        create table public.managed_runtime_sessions (id uuid primary key, token_id uuid, session_hash text, expires_at timestamptz);
        create function public.claim_three_usage_trial_key() returns jsonb language sql as 'select null::jsonb';
        create schema hintio_private; create function hintio_private.claim_three_usage_trial_key() returns jsonb language sql as 'select null::jsonb';`);
    for (const file of [
        '20261110173844_paid_license_lifecycle.sql',
        '20261110174747_paid_billing_status_guards.sql',
        '20261112151043_guard_trial_claims_by_network_and_device.sql',
        '20261123115453_product_analytics.sql',
        '20261127120000_per_user_analytics.sql',
        '20261203120000_fifteen_day_pass.sql',
        '20261214000000_revoke_all_trial_keys.sql',
        '20261214080341_holiday_offer_and_trials.sql',
    ])
        await db.exec(migration(file));
    return db;
}

test('trials: 3 sessions of 10 minutes, one per browser, five per network, revoked keys stay revoked', async () => {
    const db = await database();
    const network = 'a'.repeat(64);
    const user = async () => {
        const id = randomUUID();
        await db.query('insert into auth.users (id, email) values ($1, $2)', [id, 'qa@hintio.invalid']);
        return id;
    };
    const claim = async (id: string, browser: number) => {
        const { rows } = await db.query<{ result: any }>('select public.claim_trial_access($1, $2, $3) as result', [
            id,
            network,
            browser.toString(16).padStart(64, '0'),
        ]);
        return rows[0].result;
    };
    const first = await user();
    const trial = await claim(first, 1);
    assert.equal(trial.max_interviews, 3);
    assert.equal(trial.minutes_per_interview, 10);

    const session = async () => {
        const { rows } = await db.query<{ result: { expiresAt: string } | null }>('select public.start_managed_runtime($1, $2, $3) as result', [
            trial.access_key,
            randomUUID(),
            'b'.repeat(64),
        ]);
        return rows[0].result;
    };
    for (let n = 0; n < 3; n++) {
        const minutes = (Date.parse((await session())!.expiresAt) - Date.now()) / 60000;
        assert.ok(minutes > 9.5 && minutes <= 10.1, `session lasted ${minutes} minutes`);
    }
    assert.equal(await session(), null, 'no fourth session');

    await assert.rejects(claim(await user(), 1), /TRIAL_NETWORK_OR_DEVICE_USED/);
    for (let n = 2; n <= 5; n++) assert.equal((await claim(await user(), n)).is_new, true);
    await assert.rejects(claim(await user(), 6), /TRIAL_NETWORK_OR_DEVICE_USED/);
    await db.query(`update public.access_tokens set status = 'blocked', is_active = false where sold_to = $1`, [first]);
    await assert.rejects(claim(first, 1), /TRIAL_ENDED/);
    await db.close();
});

test('a holiday payment grants 60 days, stacks on a second purchase and is withdrawn on refund', async () => {
    const db = await database();
    const owner = randomUUID();
    await db.query('insert into auth.users (id, email) values ($1, $2)', [owner, 'qa@hintio.invalid']);
    const paid = new Date(Date.now() - 1000).toISOString();
    const record = async (id: string) => {
        const { rows } = await db.query<{ result: any }>('select public.record_billing_payment($1::jsonb) as result', [
            JSON.stringify({
                payment_id: id,
                user_id: owner,
                email: 'qa@hintio.invalid',
                plan: 'holiday',
                amount: 204900,
                currency: 'INR',
                paid_at: paid,
                period_start: paid,
                period_end: new Date(Date.now() + 60 * 86400_000).toISOString(),
            }),
        ]);
        return rows[0].result;
    };
    const days = (until: string) => Math.round((Date.parse(until) - Date.now()) / 86400_000);
    const first = await record('pay_one');
    assert.equal(days(first.validUntil), 60);
    const second = await record('pay_two');
    assert.equal(second.licenseKey, first.licenseKey);
    assert.equal(days(second.validUntil), 120);
    await db.query('select public.record_billing_refund($1, $2)', ['pay_two', 204900]);
    const { rows } = await db.query<{ valid_until: string }>('select valid_until from public.licenses');
    assert.equal(days(String(new Date(rows[0].valid_until).toISOString())), 60);
    await db.close();
});
