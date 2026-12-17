-- 063: DIY drying rentals. Packages A-D, prices and provider payout set here (editable), orders offered to
-- local providers (first to accept wins), winner gets a lead + estimate in the Pro Portal. DIY templates
-- added to every company's estimate templates (top of the list, editable).

-- 1. Packages and settings (change prices here any time)
create table if not exists diy_packages (
  code text primary key,                 -- A, B, C, D
  name text not null,
  blurb text,
  price numeric not null default 0,      -- customer price for the first min_days (A-C)
  extra_day numeric not null default 0,  -- customer price per extra day (A-C)
  air_movers int not null default 0,
  dehus int not null default 0,
  air_scrubbers int not null default 0,
  sort int not null default 0,
  active boolean not null default true
);
insert into diy_packages (code, name, blurb, price, extra_day, air_movers, dehus, air_scrubbers, sort) values
 ('A','Package A: Small leak','One bathroom, a kitchen sink or a small spot. 2 air movers and 1 dehumidifier.',299,60,2,1,0,1),
 ('B','Package B: One room','A bedroom, a basement corner or one wet room. 4 air movers and 2 dehumidifiers, plus a moisture meter.',599,120,4,2,0,2),
 ('C','Package C: Several rooms','Several rooms or a whole floor. 8 air movers, 2 large dehumidifiers and an air scrubber.',1199,240,8,2,1,3),
 ('D','Package D: Build your own','Pick how many air movers, dehumidifiers and air scrubbers you need.',0,0,0,0,0,4)
on conflict (code) do nothing;

create table if not exists diy_settings (key text primary key, value numeric not null, label text);
insert into diy_settings (key, value, label) values
 ('min_days',3,'Minimum rental days'),
 ('delivery',99,'Delivery and pickup, within the free miles'),
 ('free_miles',15,'Miles included in delivery'),
 ('per_mile',2.5,'Per mile past the free miles (provider adds if needed)'),
 ('setup',75,'Optional setup and placement'),
 ('moisture_check',149,'Optional pro moisture check at pickup'),
 ('d_air_mover_day',25,'Package D: air mover per day'),
 ('d_dehu_day',75,'Package D: dehumidifier per day'),
 ('d_air_scrubber_day',95,'Package D: air scrubber per day'),
 ('d_minimum',299,'Package D: minimum before delivery'),
 ('payout_pct',80,'Provider payout, % of the order total (FixAFlood keeps the rest)')
on conflict (key) do nothing;

-- 2. Orders
create table if not exists diy_orders (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  lead_id uuid references leads(id) on delete set null,
  package text not null references diy_packages(code),
  days int not null,
  air_movers int not null default 0, dehus int not null default 0, air_scrubbers int not null default 0,
  setup boolean not null default false, moisture_check boolean not null default false,
  lines jsonb not null default '[]'::jsonb,       -- [{description, qty, unit, unit_price}]
  customer_total numeric not null,
  provider_payout numeric not null,
  platform_fee numeric not null,
  zip text, territory_slug text,
  status text not null default 'offered' check (status in ('offered','accepted','no_provider','cancelled','completed')),
  accepted_company text, accepted_company_id uuid, accepted_at timestamptz,
  estimate_id uuid,
  created_at timestamptz not null default now()
);
alter table lead_offers add column if not exists company_id uuid;
alter table lead_offers add column if not exists kind text;

alter table diy_packages enable row level security;
alter table diy_settings enable row level security;
alter table diy_orders enable row level security;
drop policy if exists "staff all diy_packages" on diy_packages;
create policy "staff all diy_packages" on diy_packages for all to authenticated using (is_staff()) with check (is_staff());
drop policy if exists "staff all diy_settings" on diy_settings;
create policy "staff all diy_settings" on diy_settings for all to authenticated using (is_staff()) with check (is_staff());
drop policy if exists "staff read diy_orders" on diy_orders;
create policy "staff read diy_orders" on diy_orders for select to authenticated using (is_staff());

-- 3. DIY templates at the top of every company's estimate templates (editable, re-run safe)
create or replace function seed_diy_templates(cid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p record; t uuid; s record;
  st jsonb := (select jsonb_object_agg(key, value) from diy_settings);
begin
  for p in select * from diy_packages where active order by sort loop
    if exists (select 1 from estimate_templates where company_id = cid and code = 'DIY-' || p.code) then continue; end if;
    insert into estimate_templates (company_id, code, profit_center, name, description, sort)
      values (cid, 'DIY-' || p.code, 'DIY Rental', 'DIY ' || p.name, p.blurb, -100 + p.sort) returning id into t;
    if p.code = 'D' then
      insert into estimate_template_lines (template_id, seq, section, description, unit, qty_formula, default_price) values
        (t,1,'DIY drying rental','Air mover rental','DA','am_days',(st->>'d_air_mover_day')::numeric),
        (t,2,'DIY drying rental','Dehumidifier rental','DA','dehu_days',(st->>'d_dehu_day')::numeric),
        (t,3,'DIY drying rental','Air scrubber rental','DA','afd_days',(st->>'d_air_scrubber_day')::numeric);
    else
      insert into estimate_template_lines (template_id, seq, section, description, unit, qty_formula, default_price) values
        (t,1,'DIY drying rental', p.name || ' (' || p.air_movers || ' air movers, ' || p.dehus || ' dehumidifier' || case when p.dehus > 1 then 's' else '' end
           || case when p.air_scrubbers > 0 then ', ' || p.air_scrubbers || ' air scrubber' else '' end || '), first ' || (st->>'min_days') || ' days','EA','1',p.price),
        (t,2,'DIY drying rental','Extra rental day','DA','max(days-' || (st->>'min_days') || ',0)',p.extra_day);
    end if;
    insert into estimate_template_lines (template_id, seq, section, description, unit, qty_formula, default_price, note) values
      (t,10,'Delivery','Delivery and pickup (within ' || (st->>'free_miles') || ' miles)','EA','1',(st->>'delivery')::numeric,null),
      (t,11,'Delivery','Extra mileage past ' || (st->>'free_miles') || ' miles','MI','0',(st->>'per_mile')::numeric,'Set the miles if needed'),
      (t,12,'Add-ons','Setup and placement','EA','0',(st->>'setup')::numeric,'Optional: set qty to 1'),
      (t,13,'Add-ons','Pro moisture check at pickup','EA','0',(st->>'moisture_check')::numeric,'Optional: set qty to 1');
  end loop;
end $$;
revoke all on function seed_diy_templates(uuid) from public, anon, authenticated;
select seed_diy_templates(id) from companies;

create or replace function companies_seed_diy() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform seed_diy_templates(new.id); return new; end $$;
drop trigger if exists companies_diy_templates on companies;
create trigger companies_diy_templates after insert on companies for each row execute function companies_seed_diy();

select (select count(*) from diy_packages) as packages, (select count(*) from estimate_templates where code like 'DIY-%') as diy_templates;
