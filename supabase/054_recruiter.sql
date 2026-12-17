-- FixAFlood Script 54: recruiter agent
-- Tracks where each listed mold company is in the follow-up sequence, logs every recruiting email,
-- and runs the recruiter every weekday at 8:30 am Pacific (16:30 UTC; 7:30 am during daylight time).
-- Run in Supabase > SQL Editor (fresh tab). Safe to re-run.

alter table mold_contacts add column if not exists recruit_step int not null default 0;   -- 0 none, 1 teaser/intro, 2 follow-up, 3 last note, 9 stopped (claimed)
alter table mold_contacts add column if not exists recruit_last_at timestamptz;
alter table mold_contacts add column if not exists recruit_next_at timestamptz;
create index if not exists mold_contacts_recruit_idx on mold_contacts (recruit_step, recruit_next_at);

-- Companies that already got a teaser start at step 1 (first follow-up 3 days after the teaser)
update mold_contacts set recruit_step = 1, recruit_last_at = last_teaser_at, recruit_next_at = last_teaser_at + interval '3 days'
where last_teaser_at is not null and recruit_step = 0;

create table if not exists recruit_touches (
  id uuid primary key default gen_random_uuid(),
  listing_id text, email text, company text,
  step int, kind text,            -- teaser, intro, followup, final
  subject text,
  sent_at timestamptz not null default now()
);
create index if not exists recruit_touches_email_idx on recruit_touches (lower(email), sent_at desc);
alter table recruit_touches enable row level security;
drop policy if exists "staff read recruit_touches" on recruit_touches;
create policy "staff read recruit_touches" on recruit_touches for select to authenticated using (is_staff());

select cron.unschedule(jobid) from cron.job where jobname = 'mold-recruiter';
select cron.schedule('mold-recruiter', '30 16 * * 1-5', $job$
  select net.http_post(
    url := 'https://ndmpnrolasnmififwhah.supabase.co/functions/v1/directory',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.app_secrets where name = 'cron_secret')),
    body := '{"action":"recruit"}'::jsonb
  );
$job$);

select jobname, schedule, active from cron.job where jobname in ('mold-dispatch', 'mold-recruiter');
