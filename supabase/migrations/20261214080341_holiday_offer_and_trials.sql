-- Holiday 2026: free trials return (3 sessions of 10 minutes) and a buy-1-get-1 pass (INR 2,049 for 60 days).
begin;

-- 1. Trials. Several people can sit behind one public IP, so an IP allows five new trials in 30 days.
--    One trial per account and per browser still applies. Keys revoked earlier today stay revoked.
alter table public.trial_abuse_bindings drop constraint trial_abuse_bindings_pkey;
alter table public.trial_abuse_bindings add primary key (kind, binding_hash, user_id);
create unique index trial_abuse_bindings_one_per_device on public.trial_abuse_bindings (binding_hash) where kind = 'device';

create or replace function public.claim_trial_access(p_user_id uuid,p_ip_hash text,p_device_hash text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare t uuid;k text;fresh boolean:=false;until_time timestamptz;used integer;state text;lock_name text;
begin
 if p_user_id is null or p_ip_hash is null or p_device_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' or p_device_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid trial request'; end if;
 for lock_name in select x from unnest(array['trial-user:'||p_user_id::text,'trial-ip:'||p_ip_hash,'trial-device:'||p_device_hash]) as x order by x loop
  perform pg_advisory_xact_lock(hashtextextended(lock_name,0));
 end loop;
 select token_id,key_value into t,k from public.trial_key_claims where user_id=p_user_id;
 if t is null then
  if exists(select 1 from public.trial_abuse_bindings where kind='device' and binding_hash=p_device_hash) then raise exception 'TRIAL_NETWORK_OR_DEVICE_USED'; end if;
  if (select count(*) from public.trial_abuse_bindings where kind='ip' and binding_hash=p_ip_hash and created_at>now()-interval '30 days')>=5 then raise exception 'TRIAL_NETWORK_OR_DEVICE_USED'; end if;
  k:='SKI-'||upper(encode(extensions.gen_random_bytes(24),'hex'));
  insert into public.access_tokens(token_hash,label,is_active,expires_at,max_interviews,interviews_used,sold_to,sold_price_inr,status)
  values(encode(extensions.digest(convert_to(k,'UTF8'),'sha256'),'hex'),'free-download:three_usage',true,now()+interval '30 days',3,0,p_user_id::text,0,'active') returning id into t;
  insert into public.provider_secrets(token_id,provider_mode,metadata) values(t,'managed',jsonb_build_object('plan_type','three_usage','issued_for','free_download','issued_at',now()));
  insert into public.trial_key_claims(user_id,token_id,key_value) values(p_user_id,t,k);
  fresh:=true;
  insert into public.trial_abuse_bindings(kind,binding_hash,user_id) values('ip',p_ip_hash,p_user_id),('device',p_device_hash,p_user_id) on conflict do nothing;
 end if;
 select expires_at,interviews_used,status into until_time,used,state from public.access_tokens where id=t;
 if state='blocked' then raise exception 'TRIAL_ENDED'; end if;
 return jsonb_build_object('access_key',k,'max_interviews',3,'minutes_per_interview',10,'is_new',fresh,'expires_at',until_time,'interviews_remaining',greatest(0,3-used));
end; $$;
revoke all on function public.claim_trial_access(uuid,text,text) from public,anon,authenticated;
grant execute on function public.claim_trial_access(uuid,text,text) to service_role;
comment on function public.claim_trial_access(uuid,text,text) is 'Service-only atomic trial claim. One trial per account and browser, five per public IP in 30 days, 10-minute sessions.';

-- 2. Trial sessions last 10 minutes. Everything else is unchanged.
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
        expiry := least(t.expires_at, now() + case when long_session then interval '8 hours'
            when m->>'plan_type' = 'three_usage' and m->>'issued_for' = 'free_download' then interval '10 minutes'
            else interval '15 minutes' end);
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

-- 3. The holiday plan: one payment, 60 days, no renewal.
do $$
declare c record;
begin
 for c in select conname from pg_catalog.pg_constraint where conrelid='public.licenses'::regclass and contype='c' and pg_catalog.pg_get_constraintdef(oid) ilike '%plan%' loop
  execute pg_catalog.format('alter table public.licenses drop constraint %I', c.conname);
 end loop;
end $$;

create or replace function public.refresh_paid_license(p_license_id uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare l public.licenses%rowtype; p public.billing_payments%rowtype; until_time timestamptz; start_time timestamptz;
begin
 select * into strict l from public.licenses where id=p_license_id for update;
 until_time:=l.legacy_valid_until;
 if l.plan in ('yearly','holiday') then
  for p in select * from public.billing_payments where license_id=l.id and amount_refunded<amount order by paid_at,payment_id loop
   start_time:=greatest(p.paid_at,until_time);
   until_time:=start_time+case when l.plan='holiday' then interval '60 days' else interval '365 days' end;
   update public.billing_payments set period_start=start_time,period_end=until_time where payment_id=p.payment_id;
  end loop;
 else
  select greatest(l.legacy_valid_until,max(period_end)) into until_time from public.billing_payments where license_id=l.id and amount_refunded<amount;
 end if;
 update public.licenses set valid_until=until_time,status=case when until_time>now() then 'active' else 'expired' end where id=l.id;
 update public.access_tokens set expires_at=coalesce(until_time,now()),
  is_active=case when status='blocked' then false else coalesce(until_time>now(),false) end,
  status=case when status='blocked' then 'blocked' when until_time>now() then 'active' else 'expired' end
 where id=l.access_token_id;
end; $$;

create or replace function public.record_billing_payment(p jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare l public.licenses%rowtype; old_payment public.billing_payments%rowtype; v_token_id uuid;
 owner_id uuid:=(p->>'user_id')::uuid; plan_name text:=p->>'plan'; sub_id text:=nullif(p->>'subscription_id','');
 payment_id_value text:=p->>'payment_id'; paid_time timestamptz:=(p->>'paid_at')::timestamptz;
 from_time timestamptz:=(p->>'period_start')::timestamptz; end_time timestamptz:=(p->>'period_end')::timestamptz;
begin
 if owner_id is null or plan_name is null or plan_name not in ('monthly','yearly','holiday') or coalesce(payment_id_value,'') !~ '^pay_[A-Za-z0-9]+$' or coalesce(p->>'email','')='' then raise exception 'Invalid verified payment'; end if;
 if coalesce((p->>'amount')::integer,0)<=0 or (p->>'currency') is distinct from 'INR' or from_time is null or end_time is null or paid_time is null or end_time<=from_time or paid_time>now()+interval '10 minutes' then raise exception 'Invalid payment terms'; end if;
 perform pg_advisory_xact_lock(hashtextextended('billing-owner:'||owner_id::text||':'||plan_name,0));
 select * into old_payment from public.billing_payments where payment_id=payment_id_value;
 if found then
  select * into strict l from public.licenses where id=old_payment.license_id;
  if l.user_id<>owner_id or l.plan<>plan_name then raise exception 'Payment ownership mismatch'; end if;
  return jsonb_build_object('licenseKey',l.license_key,'licenseId',l.id,'plan',l.plan,'validUntil',l.valid_until,'reused',true,'accessStatus',(select status from public.access_tokens where id=l.access_token_id));
 end if;
 if sub_id is not null then
  select * into l from public.licenses where razorpay_subscription_id=sub_id for update;
 else
  select * into l from public.licenses where razorpay_payment_id=payment_id_value for update;
  if l.id is null and plan_name in ('yearly','holiday') then select * into l from public.licenses where user_id=owner_id and plan=plan_name and access_token_id is not null and razorpay_subscription_id is null order by created_at desc limit 1 for update; end if;
 end if;
 if l.id is null then
  select * into l from public.licenses where user_id=owner_id and plan=plan_name and access_token_id is null and razorpay_payment_id is null and razorpay_subscription_id is null order by created_at desc limit 1 for update;
  if l.id is not null then update public.licenses set razorpay_payment_id=payment_id_value,razorpay_subscription_id=sub_id,billing_status='active' where id=l.id; end if;
 end if;
 if l.id is not null and (l.user_id is distinct from owner_id or l.plan is distinct from plan_name) then raise exception 'License ownership mismatch'; end if;
 if l.id is null then
  insert into public.licenses(user_id,email,license_key,plan,status,razorpay_payment_id,razorpay_subscription_id,billing_status)
  values(owner_id,p->>'email','SKI-'||upper(encode(extensions.gen_random_bytes(12),'hex')),plan_name,'active',payment_id_value,sub_id,'active') returning * into l;
 end if;
 if l.access_token_id is null then
  insert into public.access_tokens(token_hash,label,is_active,expires_at,max_interviews,interviews_used,sold_price_inr,status)
  values(encode(extensions.digest(convert_to(l.license_key,'UTF8'),'sha256'),'hex'),'paid:'||plan_name,true,end_time,2147483647,0,ceil((p->>'amount')::numeric/100)::integer,'active')
  on conflict(token_hash) do update set expires_at=greatest(public.access_tokens.expires_at,excluded.expires_at) returning id into v_token_id;
  update public.licenses set access_token_id=v_token_id where id=l.id;
 else v_token_id:=l.access_token_id; end if;
 insert into public.provider_secrets(token_id,provider_mode,metadata) values(v_token_id,'managed',jsonb_build_object('plan_type','paid_'||plan_name,'provider','openai','billing_license_id',l.id,'sessionTimeoutMs',null,'session_timeout_ms',null,'sessionLimitMs',null))
 on conflict(token_id) do update set metadata=public.provider_secrets.metadata||excluded.metadata;
 update public.access_tokens set max_interviews=2147483647 where id=v_token_id;
 insert into public.billing_payments(payment_id,license_id,subscription_id,amount,currency,paid_at,period_start,period_end,amount_refunded)
 values(payment_id_value,l.id,sub_id,(p->>'amount')::integer,p->>'currency',paid_time,from_time,end_time,coalesce((p->>'amount_refunded')::integer,0));
 perform public.refresh_paid_license(l.id);
 select * into strict l from public.licenses where id=l.id;
 return jsonb_build_object('licenseKey',l.license_key,'licenseId',l.id,'plan',l.plan,'validUntil',l.valid_until,'reused',false,'accessStatus',(select status from public.access_tokens where id=l.access_token_id));
end; $$;

-- 4. Count holiday plan clicks in the existing analytics.
alter table hintio_analytics.events drop constraint events_allowed_values;
alter table hintio_analytics.events add constraint events_allowed_values check (
    (source = 'web' and app_version is null and distribution is null and (
        (event_name = 'page_viewed' and event_value in ('/', '/workflows', '/shortcuts', '/get-started', '/download', '/access', '/pricing', '/privacy', '/terms', '/contact'))
        or (event_name = 'download_clicked' and event_value in ('production', 'preview'))
        or (event_name = 'trial_clicked' and event_value = 'free_trial')
        or (event_name = 'upgrade_clicked' and event_value in ('monthly', 'yearly', 'holiday'))
        or (event_name = 'desktop_linked' and event_value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
        or (event_name = 'account_linked' and event_value ~ '^acct_[0-9a-f]{32}$')
    ))
    or (source = 'desktop' and app_version is not null and app_version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'
        and distribution is not null and distribution in ('installer', 'store') and (
        (event_name = 'session_started' and event_value in ('speaker_only', 'mic_only', 'both', 'none'))
        or (event_name = 'onboarding_step' and event_value in ('welcome', 'context', 'review'))
        or (event_name = 'onboarding_completed' and event_value in ('blank', 'provided'))
        or (event_name = 'session_start_blocked' and event_value in ('missing_key', 'setup_required', 'update_required', 'initialization_failed'))
        or (event_name = 'session_profile' and event_value in ('interview', 'technical-interview', 'sales', 'meeting', 'presentation', 'negotiation', 'exam'))
        or (event_name = 'session_answered' and event_value = 'completed')
        or (event_name = 'session_ended' and event_value in ('under_1m', '1_to_5m', '5_to_15m', '15m_plus'))
        or (event_name = 'feature_used' and event_value in ('single_screenshot', 'multi_screenshot', 'debug_screenshot', 'history', 'settings', 'ai_context'))
        or (event_name = 'app_launched' and event_value in ('first', 'returning'))
        or (event_name = 'web_link_opened' and event_value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
    ))
);

commit;
