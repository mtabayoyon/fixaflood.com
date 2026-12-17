-- 059: customer reviews on directory profiles (restoration, mold, plumbers)
create table if not exists public.profile_reviews (
  id uuid primary key default gen_random_uuid(),
  listing text not null,               -- profile path, e.g. /plumbers/colorado/denver/acme-plumbing/
  listing_id text,                     -- mold_contacts / water_contacts listing id when known
  company text,
  rating int not null check (rating between 1 and 5),
  body text not null,
  reviewer_name text not null,
  reviewer_email text not null,
  reviewer_city text,
  status text not null default 'pending' check (status in ('pending','published','removed')),
  verify_token text not null unique,
  reply_token text not null unique,
  reply text,
  reply_at timestamptz,
  created_at timestamptz not null default now(),
  verified_at timestamptz
);
create index if not exists profile_reviews_listing on public.profile_reviews (listing, status, created_at desc);
create unique index if not exists profile_reviews_one_per_email on public.profile_reviews (listing, lower(reviewer_email)) where status <> 'removed';
alter table public.profile_reviews enable row level security;
-- no public policies: the directory edge function (service role) reads and writes; the page never sees emails or tokens.

