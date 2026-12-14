-- Owner decision 2026-12-14: free trials are switched off, and every trial key
-- already claimed loses access immediately, including keys with sessions left.
-- Paid keys (sold_price_inr > 0) are never touched. Applied to production on 2026-12-14 (121 keys blocked).
begin;

-- 1. Which keys are trial keys: anything issued through the trial claim flow.
create temporary table revoked_trial_tokens on commit drop as
select t.id
from public.access_tokens t
where coalesce(t.sold_price_inr, 0) = 0
  and (t.label = 'free-download:three_usage'
       or t.id in (select token_id from public.trial_key_claims));

-- 2. Revoke them on every field a key check might read.
--    'blocked' is the sticky status the paid lifecycle never reactivates.
update public.access_tokens t
set is_active       = false,
    status          = 'blocked',
    expires_at      = least(t.expires_at, now()),
    interviews_used = greatest(coalesce(t.interviews_used, 0), coalesce(t.max_interviews, 0)),
    updated_at      = now()
where t.id in (select id from revoked_trial_tokens);

-- 3. End any trial session that is running right now.
update public.managed_runtime_sessions s
set expires_at = now()
where s.token_id in (select id from revoked_trial_tokens)
  and s.expires_at > now();

-- 4. No new trial keys, even if the old claim-trial-access edge function is still deployed.
create or replace function public.claim_trial_access(p_user_id uuid, p_ip_hash text, p_device_hash text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  raise exception using errcode = 'P0001',
    message = 'Free trials are no longer available. Monthly and yearly access is available on the Pricing page.';
end; $$;
revoke all on function public.claim_trial_access(uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_trial_access(uuid, text, text) to service_role;
comment on function public.claim_trial_access(uuid, text, text) is
  'Disabled by owner on 2026-12-14: free trials ended and all trial keys revoked. Previous body is in 20261112151043_guard_trial_claims_by_network_and_device.sql.';

create or replace function public.claim_three_usage_trial_key()
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  raise exception using errcode = 'P0001',
    message = 'Free trials are no longer available. Monthly and yearly access is available on the Pricing page.';
end; $$;
revoke execute on function public.claim_three_usage_trial_key() from public, anon, authenticated;

-- 5. Report what changed.
select count(*) as trial_keys_revoked,
       count(*) filter (where t.expires_at = now()) as had_time_left
from public.access_tokens t
where t.id in (select id from revoked_trial_tokens);

commit;
