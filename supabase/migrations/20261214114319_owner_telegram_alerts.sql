-- Telegram alerts to the owner for every new free trial and every newly recorded payment.
-- The bot token and chat id live in Vault as 'telegram_bot_token' and 'telegram_chat_id';
-- without both, nothing is sent. The triggers run at commit and queue the message through
-- pg_net, so an alert can never block, delay or roll back the trial claim or payment.
create extension if not exists pg_net;

create schema if not exists owner_alerts;
revoke all on schema owner_alerts from public, anon, authenticated;

create or replace function owner_alerts.rupees(paise integer) returns text
language sql immutable set search_path = '' as $$
  select '₹' || regexp_replace(trim(to_char(paise / 100.0, 'FM99,99,99,99,990.00')), '\.00$', '');
$$;

create or replace function owner_alerts.send(message text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  bot text;
  chat text;
begin
  select trim(decrypted_secret) into bot from vault.decrypted_secrets where name = 'telegram_bot_token';
  select trim(decrypted_secret) into chat from vault.decrypted_secrets where name = 'telegram_chat_id';
  if coalesce(bot, '') !~ '^\d{5,}:[A-Za-z0-9_-]{30,}$' or coalesce(chat, '') !~ '^-?\d{5,}$' then
    return null;
  end if;
  return net.http_post(
    url := 'https://api.telegram.org/bot' || bot || '/sendMessage',
    body := jsonb_build_object('chat_id', chat, 'text', message, 'disable_web_page_preview', true),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 5000
  );
exception when others then
  raise warning 'Owner alert was not queued: %', sqlerrm;
  return null;
end;
$$;

create or replace function owner_alerts.payment_message(p public.billing_payments) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  l public.licenses%rowtype;
  earlier integer;
  plan_name text;
begin
  select * into l from public.licenses where id = p.license_id;
  select count(*) into earlier from public.billing_payments where license_id = p.license_id and payment_id <> p.payment_id;
  plan_name := case l.plan
    when 'monthly' then 'Monthly'
    when 'yearly' then 'Yearly'
    when 'holiday' then 'Holiday offer (60 days)'
    else coalesce(l.plan, 'Paid')
  end;
  return concat_ws(E'\n',
    case when earlier > 0 then '🔁 ' || plan_name || ' renewal' else '💰 New ' || plan_name || ' purchase' end,
    owner_alerts.rupees(p.amount) || ' · ' || coalesce(l.email, 'no email on file'),
    case when coalesce(p.amount_refunded, 0) > 0 then 'Refunded ' || owner_alerts.rupees(p.amount_refunded) end,
    case when l.valid_until is not null then 'Access until ' || to_char(l.valid_until at time zone 'Asia/Kolkata', 'FMDD Mon YYYY') end
  );
end;
$$;

create or replace function owner_alerts.trial_message(c public.trial_key_claims) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  who text;
  sessions integer;
begin
  select email into who from auth.users where id = c.user_id;
  select max_interviews into sessions from public.access_tokens where id = c.token_id;
  return concat_ws(E'\n',
    '🆕 New free trial',
    coalesce(who, 'no email on file'),
    case when sessions is not null then sessions || ' sessions' end
  );
end;
$$;

create or replace function owner_alerts.on_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform owner_alerts.send(owner_alerts.payment_message(new));
  return null;
exception when others then
  raise warning 'Owner payment alert skipped: %', sqlerrm;
  return null;
end;
$$;

create or replace function owner_alerts.on_trial() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform owner_alerts.send(owner_alerts.trial_message(new));
  return null;
exception when others then
  raise warning 'Owner trial alert skipped: %', sqlerrm;
  return null;
end;
$$;

revoke all on all functions in schema owner_alerts from public, anon, authenticated;

-- Deferred to commit: the payment's licence has its final expiry by then, and a rolled-back
-- payment or trial never alerts (its queued pg_net request rolls back with it).
drop trigger if exists owner_alert_on_payment on public.billing_payments;
create constraint trigger owner_alert_on_payment
  after insert on public.billing_payments
  deferrable initially deferred
  for each row execute function owner_alerts.on_payment();

drop trigger if exists owner_alert_on_trial on public.trial_key_claims;
create constraint trigger owner_alert_on_trial
  after insert on public.trial_key_claims
  deferrable initially deferred
  for each row execute function owner_alerts.on_trial();
