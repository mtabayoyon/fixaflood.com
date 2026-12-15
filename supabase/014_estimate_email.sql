-- FixAFlood: email estimates for signature from the system (Edge Function "send-estimate" + Resend).
-- Run in Supabase > SQL Editor after 013. Safe to re-run.

alter table estimates add column if not exists sent_at timestamptz;
alter table estimates add column if not exists sent_to text;
alter table estimates add column if not exists send_count int not null default 0;
alter table estimates add column if not exists signed_notified_at timestamptz;

select 'estimate email ready' as result;
