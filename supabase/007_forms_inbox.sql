-- FixAFlood: contractor applications, directory claims and new listings (replaces those Google Sheet tabs).
-- Run in Supabase > SQL Editor after 006. Safe to re-run.
create table if not exists form_submissions (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  kind text not null check (kind in ('territory_application','directory_claim','listing')),
  status text not null default 'New',
  received_at timestamptz not null default now(),
  company text, name text, email text, phone text, website text, city text, state text,
  territory_slug text, listing_id text,
  data jsonb not null default '{}'::jsonb,
  badge_sent_at timestamptz, badge_live text, badge_checked_at timestamptz,
  notes text,
  updated_at timestamptz default now()
);
create index if not exists form_submissions_kind_idx on form_submissions (kind, status, received_at desc);
alter table form_submissions enable row level security;

drop policy if exists "Staff manage form submissions" on form_submissions;
create policy "Staff manage form submissions" on form_submissions for all to authenticated
  using (is_staff()) with check (is_staff());

drop trigger if exists form_submissions_touch on form_submissions;
create trigger form_submissions_touch before update on form_submissions for each row execute function touch_updated_at();

select count(*) as form_submissions from form_submissions;
