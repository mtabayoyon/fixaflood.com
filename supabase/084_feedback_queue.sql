-- 084: Feature suggestion queue. Statuses: new -> planned (build queue) / later (parked) / done / declined.
-- Every Monday morning the learn function emails partners@ a digest: new suggestions grouped by theme with
-- AI-ranked recommendations of what to build next, plus what's in the build queue.
alter table portal_feedback drop constraint if exists portal_feedback_status_check;
alter table portal_feedback add constraint portal_feedback_status_check check (status in ('new','planned','later','done','declined'));
alter table portal_feedback add column if not exists priority int;      -- 1 = build next
alter table portal_feedback add column if not exists theme text;
select cron.unschedule('feedback-digest') where exists (select 1 from cron.job where jobname = 'feedback-digest');
select cron.schedule('feedback-digest', '0 15 * * 1', $job$
  select net.http_post(
    url := 'https://ndmpnrolasnmififwhah.supabase.co/functions/v1/learn',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.app_secrets where name = 'cron_secret')),
    body := '{"action":"feedback_digest"}'::jsonb
  );
$job$);
select jobname, schedule from cron.job where jobname = 'feedback-digest';
