-- FixAFlood: invoices built from the job's latest executed estimate (signed, or approved through a signed work authorization,
-- repair contract or change order). Line items are copied so the invoice stays fixed. Payments received are recorded on the invoice.
-- Run in Supabase > SQL Editor after 035. Safe to re-run.

create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  lead_id uuid not null references leads(id) on delete cascade,
  estimate_id uuid references estimates(id) on delete set null,
  invoice_no text,
  status text not null default 'draft' check (status in ('draft','sent','partial','paid','void')),
  issued_on date not null default current_date,
  due_on date,
  subtotal numeric, op_pct numeric, op_amount numeric, tax_pct numeric, tax_amount numeric, total numeric not null default 0,
  amount_paid numeric not null default 0,
  notes text, terms text, payment_instructions text,
  public_token uuid not null default gen_random_uuid(),
  sent_at timestamptz, sent_to text, send_count int not null default 0,
  created_by text, created_at timestamptz default now(), updated_at timestamptz default now()
);
create unique index if not exists invoices_token_idx on invoices (public_token);
create index if not exists invoices_lead_idx on invoices (lead_id, created_at desc);

create table if not exists invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  seq int default 0, section text, description text not null, unit text,
  qty numeric not null default 0, unit_price numeric not null default 0
);
create index if not exists invoice_lines_inv_idx on invoice_lines (invoice_id, seq);

create table if not exists invoice_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  amount numeric not null check (amount <> 0),
  paid_on date not null default current_date,
  method text, reference text, note text,
  recorded_by text, created_at timestamptz default now()
);
create index if not exists invoice_payments_inv_idx on invoice_payments (invoice_id);

drop trigger if exists invoices_company on invoices;
create trigger invoices_company before insert or update of lead_id on invoices for each row execute function set_company_from_lead();
drop trigger if exists invoices_touch on invoices;
create trigger invoices_touch before update on invoices for each row execute function touch_updated_at();

-- Keep amount paid and status in step with the payments
create or replace function invoice_payments_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare iid uuid; paid numeric; tot numeric; st text;
begin
  iid := coalesce(new.invoice_id, old.invoice_id);
  select coalesce(sum(amount), 0) into paid from invoice_payments where invoice_id = iid;
  select total, status into tot, st from invoices where id = iid;
  update invoices set amount_paid = paid,
    status = case when st = 'void' then 'void' when paid >= tot and tot > 0 then 'paid' when paid > 0 then 'partial' when st in ('partial','paid') then 'sent' else st end
  where id = iid;
  return null;
end $$;
drop trigger if exists invoice_payments_after on invoice_payments;
create trigger invoice_payments_after after insert or update or delete on invoice_payments for each row execute function invoice_payments_sync();
create or replace function invoice_payment_company() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.company_id := (select company_id from invoices where id = new.invoice_id); return new; end $$;
drop trigger if exists invoice_payments_company on invoice_payments;
create trigger invoice_payments_company before insert or update of invoice_id on invoice_payments for each row execute function invoice_payment_company();

alter table invoices enable row level security;
alter table invoice_lines enable row level security;
alter table invoice_payments enable row level security;
drop policy if exists "Company and staff manage" on invoices;
create policy "Company and staff manage" on invoices for all to authenticated
  using (is_staff() or company_id in (select my_company_ids()))
  with check (is_staff() or lead_id in (select id from leads where company_id in (select my_company_ids())));
drop policy if exists "Company and staff manage" on invoice_lines;
create policy "Company and staff manage" on invoice_lines for all to authenticated
  using (invoice_id in (select id from invoices)) with check (invoice_id in (select id from invoices));
drop policy if exists "Company and staff manage" on invoice_payments;
create policy "Company and staff manage" on invoice_payments for all to authenticated
  using (invoice_id in (select id from invoices)) with check (invoice_id in (select id from invoices));

-- The job's latest executed estimate
create or replace function latest_executed_estimate(lid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select e.id from estimates e
  where e.lead_id = lid and e.status <> 'void'
    and (e.status = 'signed' or exists (select 1 from job_documents d where d.estimate_id = e.id and d.status = 'signed'
          and d.kind in ('eswa_residential','eswa_commercial','eswa_tpa','repair_contract','change_order')))
  order by e.created_at desc limit 1;
$$;

-- Create an invoice from it (copies line items and totals; due date and terms from the company's document settings)
create or replace function create_invoice(lid uuid) returns json
language plpgsql security definer set search_path = public as $$
declare l leads; e estimates; c companies; eid uuid; inv uuid; n int; days int; st jsonb;
begin
  select * into l from leads where id = lid;
  if l.id is null or not (is_staff() or l.company_id in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  eid := latest_executed_estimate(lid);
  if eid is null then return json_build_object('error', 'No executed estimate yet. Get an estimate signed, or linked to a signed work authorization, repair contract or change order, first.'); end if;
  select * into e from estimates where id = eid;
  select * into c from companies where id = l.company_id;
  st := coalesce(c.doc_settings, '{}'::jsonb);
  days := coalesce(nullif(st->>'invoice_due_days','')::int, 15);
  select count(*) + 1 into n from invoices where company_id = l.company_id;
  insert into invoices (lead_id, estimate_id, invoice_no, subtotal, op_pct, op_amount, tax_pct, tax_amount, total, due_on, terms, payment_instructions, created_by)
  values (lid, e.id, 'INV-' || to_char(current_date, 'YYMM') || '-' || lpad(n::text, 4, '0'), e.subtotal, e.op_pct, e.op_amount, e.tax_pct, e.tax_amount, coalesce(e.total, 0),
          current_date + days, coalesce(st->>'invoice_terms', 'Payment is due within ' || days || ' days of the invoice date.'),
          st->>'invoice_payment_instructions', auth.email())
  returning id into inv;
  insert into invoice_lines (invoice_id, seq, section, description, unit, qty, unit_price)
  select inv, seq, section, description, unit, qty, unit_price from estimate_lines where estimate_id = e.id;
  return json_build_object('ok', true, 'id', inv, 'estimate_no', e.estimate_no, 'total', e.total);
end $$;

-- Everything an invoice shows (no costs or margins)
create or replace function invoice_context(i invoices) returns json
language plpgsql stable security definer set search_path = public as $$
declare l leads; c companies; e estimates;
begin
  select * into l from leads where id = i.lead_id;
  select * into c from companies where id = i.company_id;
  select * into e from estimates where id = i.estimate_id;
  return json_build_object(
    'invoice', json_build_object('invoice_no', i.invoice_no, 'status', i.status, 'issued_on', i.issued_on, 'due_on', i.due_on, 'subtotal', i.subtotal,
      'op_pct', i.op_pct, 'op_amount', i.op_amount, 'tax_pct', i.tax_pct, 'tax_amount', i.tax_amount, 'total', i.total, 'amount_paid', i.amount_paid,
      'balance', i.total - i.amount_paid, 'notes', i.notes, 'terms', i.terms, 'payment_instructions', i.payment_instructions, 'estimate_no', e.estimate_no),
    'lines', (select coalesce(json_agg(json_build_object('section', x.section, 'description', x.description, 'unit', x.unit, 'qty', x.qty, 'unit_price', x.unit_price) order by x.seq), '[]'::json)
              from invoice_lines x where x.invoice_id = i.id),
    'payments', (select coalesce(json_agg(json_build_object('amount', p.amount, 'paid_on', p.paid_on, 'method', p.method, 'reference', p.reference) order by p.paid_on, p.created_at), '[]'::json)
              from invoice_payments p where p.invoice_id = i.id),
    'customer', json_build_object('name', trim(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,'')), 'email', l.email, 'phone', l.phone,
      'address', l.address, 'zip', l.zip, 'claim_number', l.claim_number, 'insurance_company', l.insurance_company, 'date_of_loss', l.date_of_loss),
    'company', json_build_object('name', c.name, 'logo_url', c.logo_url, 'phone', c.phone, 'email', c.email, 'website', c.website,
      'address_line', c.address_line, 'city', c.city, 'state', c.state, 'zip', c.zip, 'license_info', c.license_info));
end $$;

create or replace function invoice_for_view(t uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare i invoices;
begin
  select * into i from invoices where public_token = t;
  if i.id is null or i.status in ('void','draft') then return json_build_object('error', 'This invoice link is not valid.'); end if;
  return invoice_context(i);
end $$;
grant execute on function invoice_for_view(uuid) to anon, authenticated;

create or replace function invoice_for_staff(iid uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare i invoices;
begin
  select * into i from invoices where id = iid;
  if i.id is null or not (is_staff() or i.company_id in (select my_company_ids())) then return json_build_object('error', 'Invoice not found.'); end if;
  return invoice_context(i);
end $$;

-- Job packages can carry invoices too
alter table job_packages add column if not exists invoice_ids uuid[] not null default '{}';
create or replace function package_for_view(t uuid) returns json
language plpgsql security definer set search_path = public as $$
declare k job_packages; c companies; l leads;
begin
  select * into k from job_packages where token = t;
  if k.id is null or k.expires_at < now() then return json_build_object('error', 'This link has expired or is not valid. Please ask for a new one.'); end if;
  update job_packages set views = views + 1, last_viewed_at = now() where id = k.id;
  select * into c from companies where id = k.company_id;
  select * into l from leads where id = k.lead_id;
  return json_build_object(
    'title', k.title, 'message', k.message, 'created_at', k.created_at,
    'company', json_build_object('name', c.name, 'logo_url', c.logo_url, 'phone', c.phone, 'email', c.email, 'website', c.website,
      'address_line', c.address_line, 'city', c.city, 'state', c.state, 'zip', c.zip, 'license_info', c.license_info),
    'job', json_build_object('customer', trim(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,'')), 'address', l.address,
      'claim_number', l.claim_number, 'insurance_company', l.insurance_company, 'date_of_loss', l.date_of_loss),
    'invoices', (select coalesce(json_agg(invoice_context(i) order by i.created_at), '[]'::json) from invoices i
                  where i.id = any(k.invoice_ids) and i.lead_id = k.lead_id and i.status <> 'void'),
    'estimates', (select coalesce(json_agg(estimate_for_signing(e.public_token) order by e.created_at), '[]'::json) from estimates e
                  where e.id = any(k.estimate_ids) and e.lead_id = k.lead_id and e.status <> 'void'),
    'documents', (select coalesce(json_agg(document_context(d) order by d.created_at), '[]'::json) from job_documents d
                  where d.id = any(k.document_ids) and d.lead_id = k.lead_id and d.status <> 'void'),
    'photos', (select coalesce(json_agg(json_build_object('path', p.path, 'room', p.room, 'caption', p.caption, 'created_at', p.created_at) order by p.room nulls last, p.created_at), '[]'::json)
               from job_photos p where p.id = any(k.photo_ids) and p.lead_id = k.lead_id));
end $$;
revoke execute on function package_for_view(uuid) from anon, authenticated, public;

select 'ready' as invoices;
