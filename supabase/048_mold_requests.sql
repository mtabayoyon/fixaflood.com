-- Script 48: mold inspection requests
-- Homeowners request a mold inspection on a mold inspector city page. The "directory" Edge Function saves each
-- request as a lead tagged service = 'mold' and routes it:
--   sold city           -> the exclusive mold inspector (email, plus their Pro Portal pipeline if they have one)
--   unsold Bay Area     -> National Indoor Environmental Testing (NIET)
--   unsold elsewhere    -> offered to Verified companies that claimed a listing in that city; first to accept gets it.
--                          Every request also emails partners@ with the city's top listed companies to call.

alter table leads add column if not exists service text not null default 'water';
create index if not exists leads_service_idx on leads (service, received_at desc);

-- One row per company a request was offered to (they get a link; the first to accept gets the homeowner's details)
create table if not exists lead_offers (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  territory_slug text,
  company text, name text, email text,
  claim_code text,                         -- the form_submissions code of their claim
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  sent_at timestamptz default now(),
  accepted_at timestamptz,
  outcome text                             -- 'won' (got the request) or 'late' (someone else accepted first)
);
create index if not exists lead_offers_lead_idx on lead_offers (lead_id);
alter table lead_offers enable row level security;
drop policy if exists "Staff read lead offers" on lead_offers;
create policy "Staff read lead offers" on lead_offers for select to authenticated using (is_staff());

select (select count(*) from leads where service = 'mold') as mold_requests, 'ready' as lead_offers;
