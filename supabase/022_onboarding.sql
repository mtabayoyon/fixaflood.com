-- FixAFlood: company onboarding pipeline. Directory listing -> claim -> verify (license, IICRC, insurance)
-- -> approve (company + owner login created, invite emailed) -> live (owner signed in and set up).
-- Run in Supabase > SQL Editor after 021. Safe to re-run.

alter table companies add column if not exists listing_id text;
alter table companies add column if not exists onboarding_status text;          -- approved, live
alter table companies add column if not exists invited_at timestamptz;
alter table companies add column if not exists live_at timestamptz;
create unique index if not exists companies_listing_idx on companies (listing_id) where listing_id is not null;

alter table form_submissions add column if not exists license_checked boolean not null default false;
alter table form_submissions add column if not exists iicrc_checked boolean not null default false;
alter table form_submissions add column if not exists insurance_checked boolean not null default false;
alter table form_submissions add column if not exists company_id uuid references companies(id) on delete set null;

-- Approve a claim: create (or link) the company, mark it claimed and verified, and add the claimant as portal owner
create or replace function approve_claim(sub uuid, tier text default 'free') returns uuid
language plpgsql security definer set search_path = public as $$
declare f form_submissions; cid uuid; base text; em text;
begin
  if not is_staff() then raise exception 'Only the FixAFlood team can approve claims'; end if;
  select * into f from form_submissions where id = sub for update;
  if f.id is null then raise exception 'Claim not found'; end if;
  em := lower(trim(coalesce(f.email, '')));
  if em = '' or em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'The claim needs a valid email for the owner login'; end if;
  cid := f.company_id;
  if cid is null and f.listing_id is not null then select id into cid from companies where listing_id = f.listing_id; end if;
  if cid is null then
    base := regexp_replace(lower(coalesce(f.company, 'company') || '-' || coalesce(f.city, '')), '[^a-z0-9]+', '-', 'g');
    base := trim(both '-' from base);
    insert into companies (name, slug, email, phone, website, listing_id, listing_tier, claimed, verified, onboarding_status, license_info, iicrc_firm, insurance_info, city, state)
    values (coalesce(nullif(f.company,''), 'New company'), base || '-' || substr(md5(random()::text), 1, 4), em, f.phone, f.website, f.listing_id,
            coalesce(tier, 'free'), true, (f.license_checked and f.iicrc_checked and f.insurance_checked), 'approved',
            nullif(f.data ->> 'License #', ''), coalesce(nullif(f.data ->> 'IICRC #', ''), nullif(f.data ->> 'IICRC', '')), nullif(f.data ->> 'Insurance', ''), f.city, f.state)
    returning id into cid;
  else
    update companies set claimed = true, verified = (f.license_checked and f.iicrc_checked and f.insurance_checked),
      onboarding_status = coalesce(onboarding_status, 'approved'), listing_id = coalesce(listing_id, f.listing_id), email = coalesce(email, em) where id = cid;
  end if;
  -- A territory applicant or a new listing that picked a city: link that territory if it is paid for and not yet linked
  if f.territory_slug is not null then
    update territories set exclusive_company_id = cid where slug = f.territory_slug and exclusive_company_id is null and status in ('sold','verifying');
  end if;
  insert into company_members (company_id, email, name, role) values (cid, em, nullif(f.name, ''), 'owner')
  on conflict (company_id, email) do update set role = 'owner';
  -- 'Verified' keeps the directory badge flow working (the website reads verified claims); otherwise 'Approved'
  update form_submissions set company_id = cid,
    status = case when f.license_checked and f.iicrc_checked and f.insurance_checked then 'Verified' else 'Approved' end where id = sub;
  return cid;
end $$;
grant execute on function approve_claim(uuid, text) to authenticated;


-- A territory bought through Stripe with no company yet: create the company from the territory and invite the buyer
create or replace function approve_territory_buyer(tid uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare t territories; cid uuid; em text; base text;
begin
  if not is_staff() then raise exception 'Only the FixAFlood team can do this'; end if;
  select * into t from territories where id = tid for update;
  if t.id is null then raise exception 'Territory not found'; end if;
  if t.exclusive_company_id is not null then return t.exclusive_company_id; end if;
  em := lower(trim(coalesce(t.contact_email, t.lead_email, '')));
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'The territory has no buyer email'; end if;
  if t.listing_id is not null then select id into cid from companies where listing_id = t.listing_id; end if;
  if cid is null then
    base := trim(both '-' from regexp_replace(lower(coalesce(t.company_name, 'company') || '-' || t.city), '[^a-z0-9]+', '-', 'g'));
    insert into companies (name, slug, email, phone, website, listing_id, listing_tier, claimed, verified, onboarding_status, home_territory_id, city, state)
    values (coalesce(nullif(t.company_name, ''), 'New partner'), base || '-' || substr(md5(random()::text), 1, 4), em, t.contact_phone, t.website,
            t.listing_id, 'exclusive', true, false, 'approved', t.id, t.city, t.state)
    returning id into cid;
  end if;
  update territories set exclusive_company_id = cid where id = t.id;
  insert into company_members (company_id, email, name, role) values (cid, em, t.contact_name, 'owner')
  on conflict (company_id, email) do update set role = 'owner';
  return cid;
end $$;
grant execute on function approve_territory_buyer(uuid) to authenticated;

-- Setup progress for every onboarding company (staff only)
drop function if exists onboarding_overview();
create or replace function onboarding_overview() returns table (
  company_id uuid, name text, slug text, listing_id text, onboarding_status text, invited_at timestamptz, live_at timestamptz,
  verified boolean, listing_tier text, owner_email text, owner_signed_in timestamptz, has_logo boolean, has_address boolean,
  has_license boolean, review_sites int, forms int, leads int, created_at timestamptz, territories text)
language sql stable security definer set search_path = public, auth as $$
  select c.id, c.name, c.slug, c.listing_id, c.onboarding_status, c.invited_at, c.live_at, c.verified, c.listing_tier,
    m.email, (select max(u.last_sign_in_at) from auth.users u join company_members cm on lower(cm.email) = lower(u.email) where cm.company_id = c.id),
    c.logo_url is not null, c.address_line is not null and c.city is not null, c.license_info is not null,
    (select count(*)::int from jsonb_object_keys(coalesce(c.doc_settings, '{}'::jsonb)) k where k in
      ('google_review_url','yelp_url','facebook_url','bbb_url','angi_url','homeadvisor_url','nextdoor_url','houzz_url','thumbtack_url','other_review_url')),
    (select count(*)::int from doc_templates t where t.company_id = c.id and not t.archived),
    (select count(*)::int from leads l where l.company_id = c.id), c.created_at,
    (select string_agg(t.city || ', ' || t.state, '; ' order by t.state, t.city) from territories t where t.exclusive_company_id = c.id)
  from companies c
  left join lateral (select email from company_members where company_id = c.id and role = 'owner' order by added_at limit 1) m on true
  where is_staff() and (c.onboarding_status is not null or c.claimed or exists (select 1 from territories t where t.exclusive_company_id = c.id));
$$;
grant execute on function onboarding_overview() to authenticated;

select 'onboarding ready' as result;
