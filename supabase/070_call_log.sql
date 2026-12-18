-- FixAFlood Script 70: phone calls to the FixAFlood number, routed by ZIP (exclusive -> claimed -> unclaimed).
create table if not exists call_log (
  id uuid primary key default gen_random_uuid(),
  call_sid text,
  caller text,                       -- 10-digit caller number
  zip text,
  territory_slug text,
  tier text,                         -- exclusive | claimed | unclaimed | none
  targets jsonb not null default '[]',   -- [{company, phone, tier}] in the order they were rung
  attempts jsonb not null default '[]',  -- [{company, status, seconds}]
  status text,                       -- ringing | connected | missed | no provider | no zip
  connected_to text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists call_log_territory_idx on call_log (territory_slug, created_at desc);
alter table call_log enable row level security;
drop policy if exists "Staff read calls" on call_log;
create policy "Staff read calls" on call_log for select to authenticated using (is_staff());
