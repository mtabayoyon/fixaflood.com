-- FixAFlood Script 53: claim checker agent
-- Each directory claim gets a review link and a place for the automatic check (verdict + report).
-- Run in Supabase > SQL Editor (fresh tab). Safe to re-run.
alter table form_submissions add column if not exists review_token text default replace(gen_random_uuid()::text, '-', '');
update form_submissions set review_token = replace(gen_random_uuid()::text, '-', '') where review_token is null;
create unique index if not exists form_submissions_review_token_idx on form_submissions (review_token);
alter table form_submissions add column if not exists check_status text;     -- running / done
alter table form_submissions add column if not exists check_verdict text;    -- verify / needs_info / reject / error
alter table form_submissions add column if not exists check_report jsonb;
alter table form_submissions add column if not exists checked_at timestamptz;
-- Claims older than this script are not re-checked automatically
update form_submissions set check_status = 'skipped' where kind = 'directory_claim' and check_status is null and received_at < now() - interval '1 hour';
select count(*) filter (where check_status is null) as waiting_for_check, count(*) as claims from form_submissions where kind = 'directory_claim';
