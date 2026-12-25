-- One database trip for the access-key checks behind the gateway's status and session requests.
-- They used to be up to four separate calls. This runs the same checks, in the same order, with the
-- same limits and the same counter names: the per-IP limit, the per-key limit, the key format, the key
-- lookup, then whether a company speech key is available. It stops at the first check that fails, so
-- later counters are left untouched, as before. The rules themselves stay in the two functions it calls.
--
-- It never returns the key or a provider credential, only whether speech is available.
-- start_managed_runtime stays a separate call: nothing that fails there can undo the counts made here,
-- and no credit is used unless the gateway has its provider keys.
create or replace function public.managed_runtime_key_check(
    p_ip_hash text,
    p_key_hash text,
    p_access_token text,
    p_has_speech_key boolean
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
    v_mode text; v_own_key text; v_expires timestamptz; v_max integer; v_used integer;
    v_found boolean; v_speech boolean; v_step text := 'access';
begin
    if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' or p_key_hash is null or p_key_hash !~ '^[a-f0-9]{64}$' then
        raise exception 'Invalid gateway request';
    end if;
    if public.enforce_access_token_rate_limit('gateway-auth-ip:' || p_ip_hash, 45, 60) is not true then
        return jsonb_build_object('status', 'limited');
    end if;
    if public.enforce_access_token_rate_limit('gateway-auth:' || p_key_hash, 12, 300) is not true then
        return jsonb_build_object('status', 'limited');
    end if;
    -- A malformed key still counts on both limits, then stops here. (The length is its own check
    -- because Postgres allows at most 255 in a {m,n} repeat.)
    if p_access_token is null or p_access_token !~ '^[A-Za-z0-9_-]+$'
       or length(p_access_token) not between 6 and 256 or left(p_access_token, 4) = 'HGW-' then
        return jsonb_build_object('status', 'malformed');
    end if;
    -- A database error past this point is returned, not raised: raising would undo the counts above.
    begin
        select r.provider_mode, r.groq_api_key, r.expires_at, r.max_interviews, r.interviews_used
        into v_mode, v_own_key, v_expires, v_max, v_used
        from public.resolve_provider_secrets(p_access_token) r;
        v_found := found;
        v_step := 'configuration';
        -- The gateway's own key, else this row's key if the company issued it, else a company key.
        -- Never a customer's own key. Also answered when no row was found, because
        -- start_managed_runtime still accepts a retry of the session that used the last credit.
        v_speech := coalesce(p_has_speech_key, false) or coalesce(v_mode = 'managed' and v_own_key <> '', false);
        if not v_speech then
            v_speech := exists (
                select 1 from public.provider_secrets p
                where p.provider_mode = 'managed' and p.metadata->>'issued_for' = 'free_download'
                  and p.groq_api_key is not null and p.groq_api_key <> ''
            );
        end if;
    exception when others then
        raise warning 'managed_runtime_key_check failed (%): %', v_step, sqlstate;
        return jsonb_build_object('status', 'failed', 'failed_step', v_step);
    end;
    return jsonb_build_object(
        'status', case when v_found then 'ok' else 'no_row' end,
        'expires_at', v_expires,
        'max_interviews', v_max,
        'interviews_used', v_used,
        'speech_ready', v_speech
    );
end; $$;
revoke all on function public.managed_runtime_key_check(text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.managed_runtime_key_check(text, text, text, boolean) to service_role;
