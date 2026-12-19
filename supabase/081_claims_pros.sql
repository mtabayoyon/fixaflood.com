-- 081: Adjuster & Estimator Directory (public adjusters, independent adjusters, estimating services).
-- Listings come from the Biz Dev prospect lists. Pros can claim their listing or add a profile for free;
-- they confirm their email, then FixAFlood staff verify it in the admin Videos & Profiles tab.
create table if not exists claims_pro_profiles (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid references bd_prospects(id) on delete set null,
  status text not null default 'unverified' check (status in ('unverified','pending','verified','rejected','removed')),
  vertical text not null check (vertical in ('public_adjuster','adjuster','estimator')),
  territory_slug text, name text not null, company text not null, title text,
  email text not null, phone text, website text, address text,
  license_no text, license_states text, areas text, bio text, xactimate boolean default false, languages text,
  token text not null default encode(gen_random_bytes(16), 'hex'),
  created_at timestamptz default now(), confirmed_at timestamptz, verified_at timestamptz
);
alter table claims_pro_profiles enable row level security;
drop policy if exists "staff manage claims pros" on claims_pro_profiles;
create policy "staff manage claims pros" on claims_pro_profiles for all to authenticated using (is_staff()) with check (is_staff());

create or replace view public_claims_pros as
  select p.id, p.territory_slug, p.vertical,
         coalesce(c.company, p.name) as name, c.name as contact, c.title,
         coalesce(c.phone, p.phone) as phone, coalesce(c.website, p.website) as website, coalesce(c.address, p.address) as address,
         p.rating, p.reviews, c.license_no, c.license_states, c.areas, c.bio, coalesce(c.xactimate, false) as xactimate, c.languages,
         (c.id is not null) as verified
    from bd_prospects p
    left join lateral (select * from claims_pro_profiles x where x.prospect_id = p.id and x.status = 'verified' order by verified_at desc limit 1) c on true
   where p.vertical in ('public_adjuster','adjuster','estimator')
  union all
  select c.id, c.territory_slug, c.vertical, c.company, c.name, c.title, c.phone, c.website, c.address, null, null,
         c.license_no, c.license_states, c.areas, c.bio, coalesce(c.xactimate,false), c.languages, true
    from claims_pro_profiles c where c.status = 'verified' and c.prospect_id is null;
grant select on public_claims_pros to anon, authenticated;
select 'claims pros ready' as status;
