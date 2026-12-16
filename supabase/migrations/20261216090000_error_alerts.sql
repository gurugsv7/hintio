-- Error alerts. Every error the gateway, payment, trial and analytics functions, the desktop app and the
-- website report is stored here and sent to the owner's Telegram through owner_alerts.send (bot token and
-- chat in Vault, see 20261214114319_owner_telegram_alerts.sql), usually within a second.
--
-- Repeats are grouped by source and code so a burst never floods the chat:
--   * the first time in a window alerts at once, then the 10th, 100th, 1000th... time in that window;
--   * windows: critical 1 minute, error 10 minutes, warning 1 hour;
--   * at most 20 alerts a minute overall; anything held back goes out with the next sweep;
--   * when a window ends with more occurrences than its last alert showed, the sweep sends one line.
-- The sweep runs every minute. It also checks that the gateway and website answer, and that scheduled
-- database jobs succeeded. A summary of yesterday's errors goes out at 09:00 IST. Events are kept 30 days.
--
-- Keys and sessions are resolved to "paid holiday · email · key 1a2b3c4d" (the same details the payment
-- and trial alerts already send). Errors from QA keys, and reports marked as tests, are stored but never sent.
-- To silence one kind for a day:
--   update owner_alerts.error_groups set muted_until = now() + interval '1 day' where code = '<code>';

create schema if not exists owner_alerts;
revoke all on schema owner_alerts from public, anon, authenticated;

create table if not exists owner_alerts.error_groups (
    fingerprint text primary key,
    source text not null,
    code text not null,
    severity text not null,
    title text not null,
    first_seen timestamptz not null default now(),
    last_seen timestamptz not null default now(),
    total_count bigint not null default 0,
    window_started_at timestamptz not null default now(),
    window_count integer not null default 0,
    -- window_count when the last alert for this window went out; 0 means none has yet.
    window_notified_count integer not null default 0,
    last_notified_at timestamptz,
    last_detail text,
    last_who text,
    last_app_version text,
    muted_until timestamptz
);

create table if not exists owner_alerts.error_events (
    id bigint generated always as identity primary key,
    at timestamptz not null default now(),
    fingerprint text not null,
    source text not null,
    code text not null,
    severity text not null,
    title text not null,
    detail text,
    who text,
    app_version text,
    context jsonb,
    notified boolean not null default false
);
create index if not exists error_events_at on owner_alerts.error_events (at);
create index if not exists error_events_fingerprint_at on owner_alerts.error_events (fingerprint, at);

-- One row per Telegram message sent by this file, for the per-minute cap.
create table if not exists owner_alerts.pings (
    id bigint generated always as identity primary key,
    at timestamptz not null default now(),
    fingerprint text
);
create index if not exists pings_at on owner_alerts.pings (at);

create table if not exists owner_alerts.probes (
    name text primary key,
    label text not null,
    method text not null check (method in ('GET', 'POST')),
    url text not null,
    body jsonb,
    expect integer[] not null,
    request_id bigint,
    sent_at timestamptz,
    failures integer not null default 0,
    down_since timestamptz
);

create table if not exists owner_alerts.state (key text primary key, value bigint);

alter table owner_alerts.error_groups enable row level security;
alter table owner_alerts.error_events enable row level security;
alter table owner_alerts.pings enable row level security;
alter table owner_alerts.probes enable row level security;
alter table owner_alerts.state enable row level security;
revoke all on all tables in schema owner_alerts from public, anon, authenticated;

-- The gateway with no key must answer 401 before any database work; the website its home page.
insert into owner_alerts.probes (name, label, method, url, body, expect) values
    ('gateway', 'Gateway (answers and speech)', 'POST', 'https://vsybqtunyuanxspxhzue.supabase.co/functions/v1/managed-runtime',
     '{"operation":"status"}', '{401}'),
    ('website', 'Website', 'GET', 'https://www.hintio.tech/', null, '{200}')
on conflict (name) do nothing;

create or replace function owner_alerts.source_label(p_source text) returns text
language sql immutable set search_path = '' as $$
    select case p_source
        when 'gateway' then 'Gateway'
        when 'billing' then 'Payments'
        when 'trial' then 'Trials'
        when 'desktop' then 'App'
        when 'web' then 'Website'
        when 'watchdog' then 'Watchdog'
        when 'database' then 'Database'
        when 'analytics' then 'Analytics'
        else initcap(p_source)
    end;
$$;

create or replace function owner_alerts.error_window(p_severity text) returns interval
language sql immutable set search_path = '' as $$
    select case p_severity when 'critical' then interval '1 minute' when 'error' then interval '10 minutes' else interval '1 hour' end;
$$;

create or replace function owner_alerts.ist(t timestamptz) returns text
language sql stable set search_path = '' as $$
    select to_char(t at time zone 'Asia/Kolkata', 'HH24:MI');
$$;

-- Sends one Telegram message unless 20 already went out in the last minute (p_force skips the cap).
create or replace function owner_alerts.ping(p_message text, p_fingerprint text default null, p_force boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
    if not p_force and (select count(*) from owner_alerts.pings where at > now() - interval '1 minute') >= 20 then
        return false;
    end if;
    insert into owner_alerts.pings (fingerprint) values (p_fingerprint);
    perform owner_alerts.send(left(p_message, 3900));
    return true;
end;
$$;

-- "paid holiday · someone@example.com · key 1a2b3c4d", from a session or access-key hash.
create or replace function owner_alerts.who(p_key_hash text, p_session_hash text, out label text, out is_test boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
    v_token uuid;
    v_label text;
    v_plan text;
    v_email text;
begin
    is_test := false;
    if p_session_hash ~ '^[a-f0-9]{64}$' then
        select s.token_id into v_token from public.managed_runtime_sessions s where s.session_hash = p_session_hash limit 1;
    end if;
    if v_token is null and p_key_hash ~ '^[a-f0-9]{64}$' then
        select t.id into v_token from public.access_tokens t where t.token_hash = p_key_hash limit 1;
    end if;
    if v_token is null then
        return;
    end if;
    select t.label into v_label from public.access_tokens t where t.id = v_token;
    select l.plan, l.email into v_plan, v_email from public.licenses l where l.access_token_id = v_token order by l.created_at desc limit 1;
    is_test := coalesce(v_label, '') ~* '(^|[^a-z])qa([^a-z]|$)';
    label := concat_ws(' · ',
        case when v_plan is not null then 'paid ' || v_plan else nullif(split_part(coalesce(v_label, ''), ':', 1), '') end,
        v_email,
        'key ' || left(v_token::text, 8));
end;
$$;

create or replace function owner_alerts.error_message(g owner_alerts.error_groups, p_previous integer) returns text
language sql stable set search_path = '' as $$
    select concat_ws(E'\n',
        case g.severity when 'critical' then '🚨' when 'error' then '🔴' else '🟠' end
            || ' ' || owner_alerts.source_label(g.source) || ' · ' || g.title,
        nullif(concat_ws(' · ', g.last_who, case when g.last_app_version is not null then 'app ' || g.last_app_version end), ''),
        g.last_detail,
        case
            when g.total_count = 1 then 'New: first time this has happened'
            when g.window_count = 1 then 'Seen ' || g.total_count || ' times since ' || to_char(g.first_seen at time zone 'Asia/Kolkata', 'FMDD Mon')
            else g.window_count || ' times since ' || owner_alerts.ist(g.window_started_at) || ' IST · '
                || g.total_count || ' since ' || to_char(g.first_seen at time zone 'Asia/Kolkata', 'FMDD Mon')
        end,
        case when p_previous > 0 then '(+' || p_previous || ' more after the last alert of the previous burst)' end,
        'code ' || g.code
    );
$$;

-- Called by the edge functions with the service role. Never raises for a well-formed report.
create or replace function public.report_error(
    p_source text,
    p_severity text,
    p_code text,
    p_title text,
    p_detail text default null,
    p_app_version text default null,
    p_context jsonb default null,
    p_key_hash text default null,
    p_session_hash text default null,
    p_who text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
    g owner_alerts.error_groups%rowtype;
    v_fp text;
    v_title text;
    v_detail text;
    v_version text;
    v_context jsonb;
    v_who text;
    v_test boolean;
    v_previous integer := 0;
    v_notify boolean := false;
begin
    if p_source is null or p_source !~ '^[a-z][a-z0-9_-]{1,31}$'
       or p_severity is null or p_severity not in ('critical', 'error', 'warning', 'test')
       or p_code is null or p_code !~ '^[A-Za-z0-9_.:/-]{1,80}$'
       or coalesce(trim(p_title), '') = '' then
        raise exception 'Invalid error report';
    end if;
    v_title := left(regexp_replace(trim(p_title), '\s+', ' ', 'g'), 160);
    v_detail := nullif(left(trim(coalesce(p_detail, '')), 1500), '');
    v_version := nullif(left(regexp_replace(coalesce(p_app_version, ''), '[^0-9A-Za-z.+-]', '', 'g'), 32), '');
    v_context := case when jsonb_typeof(p_context) = 'object' and length(p_context::text) <= 4000 then p_context end;
    select w.label, w.is_test into v_who, v_test from owner_alerts.who(p_key_hash, p_session_hash) w;
    v_who := coalesce(v_who, nullif(left(trim(coalesce(p_who, '')), 120), ''));
    v_fp := p_source || ':' || p_code;

    if p_severity = 'test' or v_test then
        insert into owner_alerts.error_events (fingerprint, source, code, severity, title, detail, who, app_version, context)
        values (v_fp, p_source, p_code, 'test', v_title, v_detail, v_who, v_version, v_context);
        return jsonb_build_object('recorded', true, 'notified', false);
    end if;

    insert into owner_alerts.error_groups (fingerprint, source, code, severity, title)
    values (v_fp, p_source, p_code, p_severity, v_title)
    on conflict (fingerprint) do nothing;
    select * into g from owner_alerts.error_groups where fingerprint = v_fp for update;

    if g.window_count > 0 and g.window_started_at < now() - owner_alerts.error_window(p_severity) then
        v_previous := g.window_count - g.window_notified_count;
        g.window_started_at := now();
        g.window_count := 0;
        g.window_notified_count := 0;
    end if;
    g.window_count := g.window_count + 1;
    g.total_count := g.total_count + 1;
    g.severity := p_severity;
    g.title := v_title;
    g.last_seen := now();
    g.last_detail := v_detail;
    g.last_who := v_who;
    g.last_app_version := v_version;

    if (g.muted_until is null or g.muted_until <= now())
       and (g.window_notified_count = 0 or g.window_count in (10, 100, 1000, 10000, 100000)) then
        v_notify := owner_alerts.ping(owner_alerts.error_message(g, v_previous), v_fp);
    end if;
    if v_notify then
        g.window_notified_count := g.window_count;
        g.last_notified_at := now();
    end if;

    update owner_alerts.error_groups set
        severity = g.severity, title = g.title, last_seen = g.last_seen, total_count = g.total_count,
        window_started_at = g.window_started_at, window_count = g.window_count, window_notified_count = g.window_notified_count,
        last_notified_at = g.last_notified_at, last_detail = g.last_detail, last_who = g.last_who, last_app_version = g.last_app_version
    where fingerprint = v_fp;
    insert into owner_alerts.error_events (fingerprint, source, code, severity, title, detail, who, app_version, context, notified)
    values (v_fp, p_source, p_code, p_severity, v_title, v_detail, v_who, v_version, v_context, v_notify);
    return jsonb_build_object('recorded', true, 'notified', v_notify);
end;
$$;

-- Reads the answers to the last health checks, alerts after two misses in a row (and every 15 minutes
-- while it lasts), says when it is back, then sends the next checks.
create or replace function owner_alerts.check_probes() returns void
language plpgsql security definer set search_path = '' as $$
declare
    p owner_alerts.probes%rowtype;
    v_status integer;
    v_timed_out boolean;
    v_error text;
    v_found boolean;
    v_why text;
    v_request bigint;
begin
    for p in select * from owner_alerts.probes order by name for update skip locked loop
        if p.request_id is not null then
            select r.status_code, r.timed_out, r.error_msg, true into v_status, v_timed_out, v_error, v_found
            from net._http_response r where r.id = p.request_id;
            if coalesce(v_found, false) then
                if v_status = any (p.expect) then
                    if p.down_since is not null then
                        perform owner_alerts.ping(
                            '✅ ' || p.label || ' is answering again (down since ' || owner_alerts.ist(p.down_since) || ' IST, about '
                                || greatest(1, round(extract(epoch from now() - p.down_since) / 60))::int || ' min)',
                            'watchdog:down:' || p.name, true);
                    end if;
                    update owner_alerts.probes set failures = 0, down_since = null where name = p.name;
                else
                    v_why := case
                        when v_timed_out then 'No answer within 10 seconds'
                        when v_error is not null then left(v_error, 200)
                        else 'Answered ' || coalesce(v_status::text, 'nothing') || ', expected ' || array_to_string(p.expect, ' or ')
                    end;
                    update owner_alerts.probes set failures = failures + 1, down_since = coalesce(down_since, p.sent_at) where name = p.name;
                    if p.failures + 1 = 2 or (p.failures + 1) % 15 = 0 then
                        perform public.report_error('watchdog', 'critical', 'down:' || p.name, p.label || ' is not answering', v_why,
                            null, jsonb_build_object('url', p.url, 'misses', p.failures + 1));
                    end if;
                end if;
            end if;
            v_found := null;
        end if;
        if p.method = 'GET' then
            v_request := net.http_get(url := p.url, timeout_milliseconds := 10000);
        else
            v_request := net.http_post(url := p.url, body := p.body, headers := '{"Content-Type": "application/json"}'::jsonb,
                timeout_milliseconds := 10000);
        end if;
        update owner_alerts.probes set request_id = v_request, sent_at = now() where name = p.name;
    end loop;
end;
$$;

-- Scheduled database jobs that failed since the last sweep.
create or replace function owner_alerts.check_cron_failures() returns void
language plpgsql security definer set search_path = '' as $$
declare
    v_last bigint;
    v_max bigint;
    r record;
    v_name text;
begin
    select coalesce(max(d.runid), 0) into v_max from cron.job_run_details d;
    select s.value into v_last from owner_alerts.state s where s.key = 'cron_runid';
    if v_last is null then
        insert into owner_alerts.state (key, value) values ('cron_runid', v_max);
        return;
    end if;
    for r in
        select d.runid, j.jobname, d.return_message from cron.job_run_details d left join cron.job j on j.jobid = d.jobid
        where d.runid > v_last and d.status = 'failed' order by d.runid limit 50
    loop
        v_name := left(regexp_replace(coalesce(r.jobname, 'unnamed'), '[^A-Za-z0-9_.-]', '_', 'g'), 60);
        perform public.report_error('database', 'error', 'cron_failed:' || v_name, 'Scheduled job failed: ' || coalesce(r.jobname, 'unnamed'),
            left(r.return_message, 500));
    end loop;
    update owner_alerts.state set value = greatest(v_last, v_max) where key = 'cron_runid';
end;
$$;

create or replace function owner_alerts.sweep() returns void
language plpgsql security definer set search_path = '' as $$
declare
    g owner_alerts.error_groups%rowtype;
begin
    -- 1. First alerts held back by the per-minute cap, most severe first.
    begin
        for g in
            select * from owner_alerts.error_groups
            where window_count > 0 and window_notified_count = 0 and (muted_until is null or muted_until <= now())
            order by case severity when 'critical' then 0 when 'error' then 1 else 2 end, last_seen
            for update skip locked
        loop
            exit when not owner_alerts.ping(owner_alerts.error_message(g, 0), g.fingerprint);
            update owner_alerts.error_groups set window_notified_count = g.window_count, last_notified_at = now() where fingerprint = g.fingerprint;
        end loop;
    exception when others then
        raise warning 'Held error alerts not sent: %', sqlerrm;
    end;

    -- 2. Windows that ended with more occurrences than their last alert showed.
    begin
        for g in
            select * from owner_alerts.error_groups
            where window_notified_count > 0 and window_count > window_notified_count
              and window_started_at < now() - owner_alerts.error_window(severity)
              and (muted_until is null or muted_until <= now())
            for update skip locked
        loop
            exit when not owner_alerts.ping(
                '↩️ ' || owner_alerts.source_label(g.source) || ' · ' || g.title || E'\n'
                    || (g.window_count - g.window_notified_count) || ' more after the last alert: ' || g.window_count
                    || ' times between ' || owner_alerts.ist(g.window_started_at) || ' and ' || owner_alerts.ist(g.last_seen) || ' IST'
                    || E'\ncode ' || g.code,
                g.fingerprint);
            update owner_alerts.error_groups set window_notified_count = g.window_count where fingerprint = g.fingerprint;
        end loop;
    exception when others then
        raise warning 'Error burst summaries not sent: %', sqlerrm;
    end;

    begin
        perform owner_alerts.check_probes();
    exception when others then
        raise warning 'Health checks skipped: %', sqlerrm;
    end;

    begin
        perform owner_alerts.check_cron_failures();
    exception when others then
        raise warning 'Scheduled job check skipped: %', sqlerrm;
    end;
end;
$$;

-- Yesterday (IST) in one message: totals by severity, the most frequent errors, and the busiest hour.
create or replace function owner_alerts.daily_digest() returns text
language plpgsql security definer set search_path = '' as $$
declare
    v_from timestamptz := (date_trunc('day', now() at time zone 'Asia/Kolkata') - interval '1 day') at time zone 'Asia/Kolkata';
    v_to timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
    v_day text := to_char(v_from at time zone 'Asia/Kolkata', 'FMDD Mon');
    v_total bigint;
    v_critical bigint;
    v_error bigint;
    v_warning bigint;
    v_top text;
    v_hour text;
    v_message text;
begin
    select count(*), count(*) filter (where severity = 'critical'), count(*) filter (where severity = 'error'),
           count(*) filter (where severity = 'warning')
    into v_total, v_critical, v_error, v_warning
    from owner_alerts.error_events where at >= v_from and at < v_to and severity <> 'test';

    if v_total = 0 then
        v_message := '📊 ' || v_day || ' (IST): no errors 🎉';
    else
        select string_agg('• ' || owner_alerts.source_label(source) || ' · ' || title || ' — ' || n
                              || case when people > 1 then ' (' || people || ' people)' else '' end, E'\n' order by n desc)
        into v_top
        from (
            select source, max(title) as title, count(*) as n, count(distinct who) as people
            from owner_alerts.error_events
            where at >= v_from and at < v_to and severity <> 'test'
            group by source, code
            order by count(*) desc
            limit 8
        ) top;
        select to_char(h, 'HH24') || ':00 (' || n || ')' into v_hour
        from (
            select date_trunc('hour', at at time zone 'Asia/Kolkata') as h, count(*) as n
            from owner_alerts.error_events where at >= v_from and at < v_to and severity <> 'test'
            group by 1 order by 2 desc limit 1
        ) busiest;
        v_message := concat_ws(E'\n',
            '📊 Errors on ' || v_day || ' (IST): ' || v_total,
            '🚨 ' || v_critical || ' critical · 🔴 ' || v_error || ' errors · 🟠 ' || v_warning || ' warnings',
            '',
            v_top,
            '',
            'Busiest hour: ' || v_hour);
    end if;
    perform owner_alerts.ping(v_message, 'digest', true);
    return v_message;
end;
$$;

create or replace function owner_alerts.cleanup() returns void
language plpgsql security definer set search_path = '' as $$
begin
    delete from owner_alerts.error_events where at < now() - interval '30 days';
    delete from owner_alerts.pings where at < now() - interval '2 days';
    delete from owner_alerts.error_groups where last_seen < now() - interval '90 days';
    begin
        delete from cron.job_run_details where end_time < now() - interval '7 days';
    exception when others then
        raise warning 'Old scheduled job runs not removed: %', sqlerrm;
    end;
end;
$$;

revoke all on all functions in schema owner_alerts from public, anon, authenticated;
revoke all on function public.report_error(text, text, text, text, text, text, jsonb, text, text, text) from public, anon, authenticated;
grant execute on function public.report_error(text, text, text, text, text, text, jsonb, text, text, text) to service_role;

do $$
begin
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        perform cron.schedule('hintio-error-alerts-sweep', '* * * * *', 'select owner_alerts.sweep()');
        -- 03:30 UTC is 09:00 IST.
        perform cron.schedule('hintio-error-alerts-digest', '30 3 * * *', 'select owner_alerts.daily_digest(); select owner_alerts.cleanup();');
    end if;
end;
$$;
