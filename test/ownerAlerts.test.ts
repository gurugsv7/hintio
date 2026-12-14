import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/20261214114319_owner_telegram_alerts.sql', import.meta.url), 'utf8');

test('owner alerts read the bot token and chat from Vault, never from the migration', () => {
    assert.match(sql, /vault\.decrypted_secrets where name = 'telegram_bot_token'/);
    assert.match(sql, /vault\.decrypted_secrets where name = 'telegram_chat_id'/);
    assert.doesNotMatch(sql, /\d{5,}:[A-Za-z0-9_-]{30,}/);
});

test('alerts fire once at commit for new payments and trials', () => {
    for (const table of ['public.billing_payments', 'public.trial_key_claims']) {
        assert.match(sql, new RegExp(`after insert on ${table.replace('.', '\\.')}\\s+deferrable initially deferred`));
    }
});

test('an alert failure can never break a payment or trial claim', () => {
    const handlers = sql.match(/create or replace function owner_alerts\.(send|on_payment|on_trial)\([\s\S]*?\n\$\$;/g) || [];
    assert.equal(handlers.length, 3);
    for (const body of handlers) assert.match(body, /exception when others then/);
});

test('only the database itself can send alerts', () => {
    assert.match(sql, /revoke all on schema owner_alerts from public, anon, authenticated;/);
    assert.match(sql, /revoke all on all functions in schema owner_alerts from public, anon, authenticated;/);
});
