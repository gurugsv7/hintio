-- 15-day pass: one personal key per account, issued by the owner for an email campaign.
-- The key waits unused until its activation deadline. The first session starts the 15 days,
-- and sessions behave like paid ones (8 hours, renewed while in use). Paid billing is untouched.

create table public.promo_passes (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    campaign text not null check (campaign ~ '^[a-z0-9-]{3,40}$'),
    token_id uuid not null unique references public.access_tokens(id) on delete cascade,
    key_value text not null unique,
    created_at timestamptz not null default now(),
    unique (user_id, campaign)
);
alter table public.promo_passes enable row level security;
alter table public.promo_passes force row level security;
revoke all on public.promo_passes from public, anon, authenticated;
grant select, insert, update on public.promo_passes to service_role;

-- Issues (or returns the existing) pass for one account. Service role only.
create or replace function public.issue_promo_pass(p_user_id uuid, p_campaign text, p_activate_by timestamptz, p_days integer default 15)
returns text language plpgsql security invoker set search_path = '' as $$
declare k text; t uuid;
begin
    if p_days not between 1 and 60 or p_activate_by <= now() or p_activate_by > now() + interval '120 days' then
        raise exception 'Invalid pass terms';
    end if;
    if not exists (select 1 from auth.users where id = p_user_id and email is not null and not coalesce(is_anonymous, false)) then
        raise exception 'Unknown account';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('promo-pass:' || p_user_id::text || ':' || p_campaign, 0));
    select key_value into k from public.promo_passes where user_id = p_user_id and campaign = p_campaign;
    if k is not null then return k; end if;
    k := 'SKI-' || upper(encode(extensions.gen_random_bytes(24), 'hex'));
    insert into public.access_tokens (token_hash, label, is_active, expires_at, max_interviews, interviews_used, sold_to, sold_price_inr, status)
    values (encode(extensions.digest(convert_to(k, 'UTF8'), 'sha256'), 'hex'), 'promo:' || p_campaign, true, p_activate_by, 2147483647, 0, p_user_id::text, 0, 'active')
    returning id into t;
    insert into public.provider_secrets (token_id, provider_mode, metadata)
    values (t, 'managed', jsonb_build_object('plan_type', 'pass', 'issued_for', 'promo', 'campaign', p_campaign, 'pass_days', p_days, 'issued_at', now()));
    insert into public.promo_passes (user_id, campaign, token_id, key_value) values (p_user_id, p_campaign, t, k);
    return k;
end; $$;
revoke all on function public.issue_promo_pass(uuid, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.issue_promo_pass(uuid, text, timestamptz, integer) to service_role;

-- Same as the live definition, plus: a pass starts its days on the first session, and pass sessions last like paid ones.
create or replace function public.start_managed_runtime(p_access_token text, p_request_id uuid, p_session_hash text)
returns jsonb language plpgsql set search_path to '' as $function$
declare
    t public.access_tokens%rowtype;
    s public.managed_runtime_sessions%rowtype;
    m jsonb;
    expiry timestamptz;
    feedback_preview boolean;
    long_session boolean;
begin
    if p_session_hash !~ '^[a-f0-9]{64}$' then
        raise exception 'Invalid session hash';
    end if;
    select * into t
    from public.access_tokens
    where token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex')
    for update;
    if not found or not t.is_active or t.status <> 'active' or t.expires_at <= now() then
        return null;
    end if;

    select * into s from public.managed_runtime_sessions where id = p_request_id;
    if found then
        if s.token_id <> t.id or s.session_hash <> p_session_hash or s.expires_at <= now() then
            return null;
        end if;
        return jsonb_build_object('expiresAt', s.expires_at, 'tokenId', t.id);
    end if;

    select metadata into m from public.provider_secrets where token_id = t.id;
    if not found then
        return null;
    end if;

    feedback_preview := coalesce(m->>'plan_type' = 'feedback_preview' and m->>'issued_for' = 'hintio_feedback', false);
    if feedback_preview then
        -- Testers sharing a feedback key keep independent sessions until the preview expires.
        expiry := t.expires_at;
    else
        if t.interviews_used >= t.max_interviews then
            return null;
        end if;
        if m->>'plan_type' = 'pass' and m->>'issued_for' = 'promo' and t.interviews_used = 0 then
            -- First session: the pass days start now.
            t.expires_at := now() + make_interval(days => least(60, greatest(1, coalesce((m->>'pass_days')::integer, 15))));
            update public.access_tokens set expires_at = t.expires_at where id = t.id;
        end if;
        long_session := coalesce(m->>'plan_type', '') like 'paid_%' or (m->>'plan_type' = 'pass' and m->>'issued_for' = 'promo');
        expiry := least(t.expires_at, now() + case when long_session then interval '8 hours' else interval '15 minutes' end);
        update public.managed_runtime_sessions
        set expires_at = least(expires_at, now())
        where token_id = t.id and expires_at > now();
        update public.access_tokens set interviews_used = interviews_used + 1, updated_at = now() where id = t.id;
    end if;

    insert into public.managed_runtime_sessions (id, token_id, session_hash, expires_at)
    values (p_request_id, t.id, p_session_hash, expiry);
    return jsonb_build_object('expiresAt', expiry, 'tokenId', t.id);
end;
$function$;
revoke all on function public.start_managed_runtime(text, uuid, text) from public, anon, authenticated;
grant execute on function public.start_managed_runtime(text, uuid, text) to service_role;

-- Pass sessions renew while in use, like paid sessions, and never beyond the pass expiry.
create or replace function public.authorize_managed_runtime(p_session_hash text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_token_id uuid; v_expiry timestamptz; v_plan text; v_issued text;
begin
 select s.token_id, t.expires_at, p.metadata->>'plan_type', p.metadata->>'issued_for'
 into v_token_id, v_expiry, v_plan, v_issued
 from public.managed_runtime_sessions s
 join public.access_tokens t on t.id = s.token_id
 join public.provider_secrets p on p.token_id = t.id
 where s.session_hash = p_session_hash and s.expires_at > now()
 and t.is_active and t.status = 'active' and t.expires_at > now()
 for update of s;
 if not found then return null; end if;
 if coalesce(v_plan, '') like 'paid_%' or (v_plan = 'pass' and v_issued = 'promo') then
  update public.managed_runtime_sessions set expires_at = least(v_expiry, now() + interval '8 hours')
  where session_hash = p_session_hash;
 end if;
 return v_token_id;
end; $$;
revoke all on function public.authorize_managed_runtime(text) from public, anon, authenticated;
grant execute on function public.authorize_managed_runtime(text) to service_role;
