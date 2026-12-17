-- FixAFlood Script 49: mold company contacts for request teasers
-- One row per listed mold company in each city (listing_id matches the directory page).
-- When an unsold city gets a request and no verified company has claimed there, the top 3 companies
-- with an email get a teaser (no homeowner details) inviting them to claim their free listing.
create table if not exists mold_contacts (
  listing_id      text primary key,
  territory_slug  text not null,
  rank            int  not null default 99,
  company         text not null,
  phone           text,
  website         text,
  email           text,
  token           text not null unique default replace(gen_random_uuid()::text, '-', ''),
  unsubscribed_at timestamptz,
  last_teaser_at  timestamptz,
  teasers_sent    int not null default 0,
  updated_at      timestamptz not null default now()
);
create index if not exists mold_contacts_territory on mold_contacts (territory_slug, rank);
create index if not exists mold_contacts_email on mold_contacts (lower(email));

alter table mold_contacts enable row level security;
drop policy if exists "staff read mold_contacts" on mold_contacts;
create policy "staff read mold_contacts" on mold_contacts for select to authenticated using (is_staff());

select 'mold_contacts ready' as status;
