-- FixAFlood: estimates (phase 3) - each company's price list, estimate templates, and estimates on leads.
-- Run in Supabase > SQL Editor after 008. Safe to re-run.

-- 1. Price list (one per company)
create table if not exists price_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  item_code text not null,
  category text,
  description text not null,
  unit text,
  price numeric not null default 0,
  unit_cost numeric,
  source text,
  notes text,
  active boolean not null default true,
  updated_at timestamptz default now(),
  unique (company_id, item_code)
);
create index if not exists price_items_company_idx on price_items (company_id, category);

-- 2. Estimate templates (one set per company)
create table if not exists estimate_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  code text not null,
  profit_center text not null default 'Other',
  name text not null,
  description text,
  sort int default 0,
  archived boolean not null default false,
  updated_at timestamptz default now(),
  unique (company_id, code)
);
create table if not exists estimate_template_lines (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references estimate_templates(id) on delete cascade,
  seq int default 0,
  section text,
  item_code text,
  description text not null,
  unit text,
  qty_formula text,           -- e.g. days, dehu_days, floor_sf*0.5, 1
  default_price numeric,
  note text
);
create index if not exists estimate_template_lines_tpl_idx on estimate_template_lines (template_id, seq);

-- 3. Estimates on leads/jobs
create table if not exists estimate_counters (company_id uuid, yr int, last int not null default 0, primary key (company_id, yr));
alter table estimate_counters enable row level security;   -- no policies: only the numbering trigger uses it

create table if not exists estimates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  lead_id uuid not null references leads(id) on delete cascade,
  estimate_no text,
  title text,
  status text not null default 'draft' check (status in ('draft','sent','signed','declined','void')),
  template_code text,
  measures jsonb not null default '{}'::jsonb,     -- days, floor_sf, wall_sf, perim_lf, rooms, dehu_days, am_days, afd_days
  op_pct numeric not null default 20,
  tax_pct numeric not null default 0,
  minimum numeric not null default 0,
  subtotal numeric, op_amount numeric, tax_amount numeric, total numeric,
  cost numeric, gross_margin numeric,
  notes text,
  terms text,
  public_token uuid not null default gen_random_uuid(),
  sent_at timestamptz, signed_at timestamptz, signer_name text,
  created_by text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists estimates_lead_idx on estimates (lead_id);
create table if not exists estimate_lines (
  id uuid primary key default gen_random_uuid(),
  estimate_id uuid not null references estimates(id) on delete cascade,
  seq int default 0,
  section text,
  item_code text,
  description text not null,
  unit text,
  qty numeric not null default 0,
  unit_price numeric not null default 0,
  unit_cost numeric,
  note text
);
create index if not exists estimate_lines_est_idx on estimate_lines (estimate_id, seq);

-- Estimate numbers per company per year: EST-26-0001
create or replace function number_estimate() returns trigger
language plpgsql security definer set search_path = public as $$
declare y int := extract(year from now())::int % 100; n int;
begin
  new.company_id := (select company_id from leads where id = new.lead_id);
  if new.estimate_no is null then
    insert into estimate_counters (company_id, yr, last) values (new.company_id, y, 1)
    on conflict (company_id, yr) do update set last = estimate_counters.last + 1 returning last into n;
    new.estimate_no := 'EST-' || lpad(y::text, 2, '0') || '-' || lpad(n::text, 4, '0');
  end if;
  return new;
end $$;
drop trigger if exists estimates_number on estimates;
create trigger estimates_number before insert on estimates for each row execute function number_estimate();
drop trigger if exists estimates_touch on estimates;
create trigger estimates_touch before update on estimates for each row execute function touch_updated_at();
drop trigger if exists price_items_touch on price_items;
create trigger price_items_touch before update on price_items for each row execute function touch_updated_at();
drop trigger if exists estimate_templates_touch on estimate_templates;
create trigger estimate_templates_touch before update on estimate_templates for each row execute function touch_updated_at();

-- 4. Access: each company's own team plus FixAFlood staff
alter table price_items enable row level security;
alter table estimate_templates enable row level security;
alter table estimate_template_lines enable row level security;
alter table estimates enable row level security;
alter table estimate_lines enable row level security;

drop policy if exists "Company and staff manage" on price_items;
create policy "Company and staff manage" on price_items for all to authenticated
  using (is_staff() or company_id in (select my_company_ids())) with check (is_staff() or company_id in (select my_company_ids()));
drop policy if exists "Company and staff manage" on estimate_templates;
create policy "Company and staff manage" on estimate_templates for all to authenticated
  using (is_staff() or company_id in (select my_company_ids())) with check (is_staff() or company_id in (select my_company_ids()));
drop policy if exists "Company and staff manage" on estimate_template_lines;
create policy "Company and staff manage" on estimate_template_lines for all to authenticated
  using (is_staff() or template_id in (select id from estimate_templates where company_id in (select my_company_ids())))
  with check (is_staff() or template_id in (select id from estimate_templates where company_id in (select my_company_ids())));
drop policy if exists "Company and staff manage" on estimates;
create policy "Company and staff manage" on estimates for all to authenticated
  using (is_staff() or company_id in (select my_company_ids()))
  with check (is_staff() or lead_id in (select id from leads where company_id in (select my_company_ids())));
drop policy if exists "Company and staff manage" on estimate_lines;
create policy "Company and staff manage" on estimate_lines for all to authenticated
  using (is_staff() or estimate_id in (select id from estimates where company_id in (select my_company_ids())))
  with check (is_staff() or estimate_id in (select id from estimates where company_id in (select my_company_ids())));

select 'estimates ready' as status;
