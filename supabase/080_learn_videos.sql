-- 080: FixAFlood Learn - pro how-to videos.
-- Pros (restoration companies, mold inspectors, plumbers, adjusters, estimators...) share a YouTube or Vimeo
-- video that teaches homeowners or other pros. They confirm their email, then AI reviews it: high scores go live,
-- clear misses are rejected with a reason, the rest wait in the admin Videos tab. Approved videos appear on the
-- public Learn hub, their own page, the city page and the pro's directory listing, with an Expert badge.
create table if not exists pro_videos (
  id uuid primary key default gen_random_uuid(),
  slug text unique,
  status text not null default 'unverified' check (status in ('unverified','reviewing','approved','review','rejected','removed')),
  email text not null, name text, company text, profession text, phone text, website text,
  territory_slug text, listing_id text, company_id uuid references companies(id) on delete set null,
  video_url text not null, provider text, video_id text, thumb_url text, channel text,
  title text not null, topic text, audience text default 'homeowners',
  summary text, transcript text,
  ai jsonb, ai_score int, ai_reason text, writeup text, takeaways jsonb,
  featured boolean not null default false,
  token text not null default encode(gen_random_bytes(16), 'hex'),
  views int not null default 0,
  created_at timestamptz default now(), verified_at timestamptz, reviewed_at timestamptz, approved_at timestamptz
);
create index if not exists pro_videos_status on pro_videos(status, approved_at desc);
create index if not exists pro_videos_terr on pro_videos(territory_slug) where status = 'approved';
alter table pro_videos enable row level security;
drop policy if exists "public reads approved videos" on pro_videos;
-- approved rows are public; the columns a visitor sees come from the view below
drop policy if exists "staff manage videos" on pro_videos;
create policy "staff manage videos" on pro_videos for all to authenticated using (is_staff()) with check (is_staff());

create or replace view learn_videos as
  select id, slug, name, company, profession, territory_slug, listing_id, video_url, provider, video_id, thumb_url, channel,
         title, topic, audience, writeup, takeaways, featured, views, approved_at,
         (select t.city from territories t where t.slug = v.territory_slug) as city,
         (select t.state from territories t where t.slug = v.territory_slug) as state
    from pro_videos v where status = 'approved';
grant select on learn_videos to anon, authenticated;

-- Count a view (public, rate-limited by the browser only; good enough for "popular" sorting)
create or replace function learn_view(s text) returns void language sql security definer set search_path = public as $$
  update pro_videos set views = views + 1 where slug = s and status = 'approved';
$$;
grant execute on function learn_view(text) to anon, authenticated;

-- Rewards earned (badge is automatic; free Pro months are applied by FixAFlood staff)
create table if not exists video_rewards (
  id uuid primary key default gen_random_uuid(),
  email text not null, company_id uuid references companies(id) on delete set null,
  reward text not null, note text, applied boolean not null default false,
  created_at timestamptz default now()
);
alter table video_rewards enable row level security;
drop policy if exists "staff manage rewards" on video_rewards;
create policy "staff manage rewards" on video_rewards for all to authenticated using (is_staff()) with check (is_staff());
select 'learn ready' as status;
