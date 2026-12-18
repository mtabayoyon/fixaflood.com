-- First-visit (24-hour) checklist for each job, saved on the lead.
alter table leads add column if not exists first_visit jsonb not null default '{}'::jsonb;
