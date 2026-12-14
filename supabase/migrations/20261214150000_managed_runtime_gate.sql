-- One database trip for every in-session gateway request (chat, transcribe, close).
-- The gateway runs near the user and the database is in Singapore, so each separate call added
-- 70-600 ms before the AI request. This runs the same checks, in the same order and with the same
-- limits as the calls it replaces: the per-IP limit, the session check, then (except for close) the
-- per-token, daily and per-operation limits. It stops at the first check that fails, so later
-- counters are left untouched, as before. Every check is its own statement because Postgres does
-- not promise to evaluate the parts of an AND or OR in order.
create or replace function public.managed_runtime_gate(
    p_ip_hash text,
    p_session_hash text,
    p_operation text,
    p_need_speech_key boolean default false
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_token_id uuid; v_key text;
begin
    if p_operation is null or p_operation not in ('chat', 'transcribe', 'close')
       or p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$'
       or (p_session_hash is not null and p_session_hash !~ '^[a-f0-9]{64}$') then
        raise exception 'Invalid gateway request';
    end if;
    if not public.enforce_access_token_rate_limit('gateway-session-ip:' || p_ip_hash, 300, 60) then
        return jsonb_build_object('status', 'ip_limited');
    end if;
    -- A malformed session credential still counts against its IP, then stops here.
    if p_session_hash is null then
        return jsonb_build_object('status', 'no_session');
    end if;
    v_token_id := public.authorize_managed_runtime(p_session_hash);
    if v_token_id is null then
        return jsonb_build_object('status', 'expired');
    end if;
    if p_operation = 'close' then
        update public.managed_runtime_sessions set expires_at = now()
        where session_hash = p_session_hash and token_id = v_token_id;
        return jsonb_build_object('status', 'closed');
    end if;
    if not public.enforce_access_token_rate_limit('gateway-total:' || v_token_id::text, 180, 60) then
        return jsonb_build_object('status', 'limited');
    end if;
    if not public.enforce_managed_daily_limit(v_token_id) then
        return jsonb_build_object('status', 'limited');
    end if;
    if not public.enforce_access_token_rate_limit(
        'gateway-' || p_operation || ':' || v_token_id::text, case when p_operation = 'chat' then 40 else 120 end, 60
    ) then
        return jsonb_build_object('status', 'limited');
    end if;
    -- The company's managed speech key, for when the gateway has no Groq key of its own.
    -- Same row the gateway used to look up on its own: never a customer's key.
    if p_need_speech_key and p_operation = 'transcribe' then
        select p.groq_api_key into v_key
        from public.provider_secrets p
        where p.provider_mode = 'managed' and p.metadata->>'issued_for' = 'free_download'
          and p.groq_api_key is not null and p.groq_api_key <> ''
        order by p.updated_at desc
        limit 1;
    end if;
    return jsonb_build_object('status', 'ok', 'speech_key', v_key);
end; $$;
revoke all on function public.managed_runtime_gate(text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.managed_runtime_gate(text, text, text, boolean) to service_role;
