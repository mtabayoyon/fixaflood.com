-- FixAFlood Script 51: screener and dispatch agents for mold requests
-- 1. Lead columns for screening (verdict, reason, score), review links, routing and escalation times
-- 2. A private secret so only the scheduler can run the dispatch sweep
-- 3. Runs the dispatch sweep every 5 minutes (pg_cron + pg_net)
-- Run in Supabase > SQL Editor. Safe to re-run.

alter table leads add column if not exists client_ip text;
alter table leads add column if not exists screen_verdict text;      -- pass / hold / released / spam
alter table leads add column if not exists screen_reason text;
alter table leads add column if not exists screen_score int;
alter table leads add column if not exists screened_by text;         -- AI or rules
alter table leads add column if not exists review_token text default replace(gen_random_uuid()::text, '-', '');
alter table leads add column if not exists routed_at timestamptz;
alter table leads add column if not exists escalated_at timestamptz;
create unique index if not exists leads_review_token_idx on leads (review_token);
create index if not exists leads_phone_received_idx on leads (phone, received_at);
create index if not exists leads_ip_received_idx on leads (client_ip, received_at);
create index if not exists leads_dispatch_idx on leads (routed_to, routed_at) where escalated_at is null;

-- Private settings only the server can read (no policies = no access from the website)
create table if not exists app_secrets (name text primary key, value text not null);
alter table app_secrets enable row level security;
insert into app_secrets (name, value) values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;

-- Dispatch sweep every 5 minutes
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'mold-dispatch';
select cron.schedule('mold-dispatch', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://ndmpnrolasnmififwhah.supabase.co/functions/v1/directory',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.app_secrets where name = 'cron_secret')),
    body := '{"action":"sweep"}'::jsonb
  );
$job$);

select jobname, schedule, active from cron.job where jobname = 'mold-dispatch';
