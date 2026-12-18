-- 073: business development prospect lists.
-- FixAFlood pre-fills each territory with local referral sources by vertical
-- (property managers, plumbers, HOAs, insurance agents, realtors, roofers,
-- contractors, home inspectors, HVAC, apartment communities). A company sees
-- the lists for the territories it owns, and can add any prospect to its own
-- Biz Dev accounts (referral_partners) with one tap.
-- The rows themselves are loaded separately (not kept in this public repo).
create table if not exists bd_prospects (
  id uuid primary key default gen_random_uuid(),
  territory_slug text not null,
  vertical text not null,          -- pm, plumber, hoa, insurance, realtor, roofer, gc, inspector, hvac, apartments
  name text not null,
  category text,                   -- Google category
  rating numeric,
  reviews int,
  website text,
  phone text,
  address text,
  place_id text,
  created_at timestamptz default now(),
  unique (territory_slug, place_id)
);
create index if not exists bd_prospects_terr_idx on bd_prospects (territory_slug, vertical);

alter table bd_prospects enable row level security;
drop policy if exists "owners and staff read bd_prospects" on bd_prospects;
create policy "owners and staff read bd_prospects" on bd_prospects for select to authenticated
  using (is_staff() or exists (select 1 from territories t
          where t.slug = bd_prospects.territory_slug and t.exclusive_company_id in (select my_company_ids())));
drop policy if exists "staff write bd_prospects" on bd_prospects;
create policy "staff write bd_prospects" on bd_prospects for all to authenticated using (is_staff()) with check (is_staff());

-- link a Biz Dev account back to the prospect it came from
alter table referral_partners add column if not exists prospect_id uuid references bd_prospects(id) on delete set null;
alter table referral_partners add column if not exists website text;
create index if not exists referral_partners_prospect_idx on referral_partners (company_id, prospect_id);
