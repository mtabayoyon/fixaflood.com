-- FixAFlood: signable job documents (work authorizations, change orders, releases, certificates).
-- Each company keeps its own editable document templates. Staff fill a document for a job, send it,
-- and the customer signs at fixaflood.com/sign/?d=<link code>. Run after 014. Safe to re-run.

-- 1. Insurance and loss details on the lead (filled once, reused on every document)
alter table leads add column if not exists date_of_loss date;
alter table leads add column if not exists property_type text;          -- residential / commercial
alter table leads add column if not exists insurance_company text;
alter table leads add column if not exists claim_number text;
alter table leads add column if not exists policy_number text;
alter table leads add column if not exists adjuster_name text;
alter table leads add column if not exists adjuster_phone text;
alter table leads add column if not exists adjuster_email text;
alter table leads add column if not exists tpa text;                     -- third-party administrator, e.g. Sedgwick

-- 2. Company document settings (rate sheets, cancellation contact, minimum charge...) used as merge fields
alter table companies add column if not exists doc_settings jsonb not null default '{}'::jsonb;

-- 3. Templates. company_id null = FixAFlood starter library (read-only for companies, copied on request)
create table if not exists doc_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  kind text not null default 'other' check (kind in ('eswa_residential','eswa_commercial','eswa_tpa','appointment','change_order',
            'repair_contract','limitations','remove_equipment','certificate_satisfaction','other')),
  name text not null,
  body text not null default '',
  company_signs boolean not null default true,    -- contractor signs (applied by the sender when sent)
  sort int not null default 100,
  archived boolean not null default false,
  library_key text,                                -- which starter template this came from
  created_at timestamptz default now(), updated_at timestamptz default now()
);
create index if not exists doc_templates_co_idx on doc_templates (company_id, sort);
create unique index if not exists doc_templates_lib_idx on doc_templates (library_key) where company_id is null;

-- 4. Documents on a job
create table if not exists job_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  lead_id uuid not null references leads(id) on delete cascade,
  template_id uuid references doc_templates(id) on delete set null,
  estimate_id uuid references estimates(id) on delete set null,
  kind text not null default 'other',
  title text not null,
  body text not null,                               -- copy of the template when created (editable per job)
  company_signs boolean not null default true,
  doc_values jsonb not null default '{}'::jsonb,    -- fields the company fills
  status text not null default 'draft' check (status in ('draft','sent','signed','declined','void')),
  public_token uuid not null default gen_random_uuid(),
  company_signer_name text, company_signer_title text, company_signed_at timestamptz,
  sent_at timestamptz, sent_to text, send_count int not null default 0,
  signed_at timestamptz, signer_name text, signed_notified_at timestamptz,
  created_by text, created_at timestamptz default now(), updated_at timestamptz default now()
);
create index if not exists job_documents_lead_idx on job_documents (lead_id, created_at desc);
create unique index if not exists job_documents_token_idx on job_documents (public_token);

create table if not exists document_signatures (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references job_documents(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  action text not null default 'signed' check (action in ('signed','declined')),
  signer_name text not null, signer_email text, initials text,
  signature_png text, reason text,
  customer_values jsonb not null default '{}'::jsonb,   -- answers the customer filled in
  snapshot jsonb not null,                              -- exactly what the customer saw
  ip text, user_agent text,
  created_at timestamptz default now()
);
create index if not exists document_signatures_doc_idx on document_signatures (document_id);

drop trigger if exists doc_templates_touch on doc_templates;
create trigger doc_templates_touch before update on doc_templates for each row execute function touch_updated_at();
drop trigger if exists job_documents_touch on job_documents;
create trigger job_documents_touch before update on job_documents for each row execute function touch_updated_at();
drop trigger if exists job_documents_company on job_documents;
create trigger job_documents_company before insert or update of lead_id on job_documents for each row execute function set_company_from_lead();

alter table doc_templates enable row level security;
alter table job_documents enable row level security;
alter table document_signatures enable row level security;
drop policy if exists "Read library and own templates" on doc_templates;
create policy "Read library and own templates" on doc_templates for select to authenticated
  using (company_id is null or is_staff() or company_id in (select my_company_ids()));
drop policy if exists "Company manages own templates" on doc_templates;
create policy "Company manages own templates" on doc_templates for all to authenticated
  using (is_staff() or company_id in (select my_company_ids())) with check (is_staff() or company_id in (select my_company_ids()));
drop policy if exists "Company and staff manage" on job_documents;
create policy "Company and staff manage" on job_documents for all to authenticated
  using (is_staff() or company_id in (select my_company_ids())) with check (is_staff() or company_id in (select my_company_ids()));
drop policy if exists "Company and staff read signatures" on document_signatures;
create policy "Company and staff read signatures" on document_signatures for select to authenticated
  using (is_staff() or company_id in (select my_company_ids()));

-- 5. Everything a document needs to fill its merge fields (no costs or margins)
create or replace function document_context(d job_documents) returns json
language plpgsql stable security definer set search_path = public as $$
declare l leads; c companies; e estimates; s document_signatures;
begin
  select * into l from leads where id = d.lead_id;
  select * into c from companies where id = d.company_id;
  if d.estimate_id is not null then select * into e from estimates where id = d.estimate_id; end if;
  select * into s from document_signatures where document_id = d.id order by created_at desc limit 1;
  return json_build_object(
    'document', json_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'body', d.body, 'status', d.status, 'values', d.doc_values,
      'company_signs', d.company_signs, 'company_signer_name', d.company_signer_name, 'company_signer_title', d.company_signer_title,
      'company_signed_at', d.company_signed_at, 'created_at', d.created_at, 'sent_at', d.sent_at, 'signed_at', d.signed_at, 'signer_name', d.signer_name),
    'company', json_build_object('name', c.name, 'logo_url', c.logo_url, 'phone', c.phone, 'email', c.email, 'website', c.website,
      'address_line', c.address_line, 'city', c.city, 'state', c.state, 'zip', c.zip, 'license_info', c.license_info,
      'iicrc_firm', c.iicrc_firm, 'insurance_info', c.insurance_info, 'settings', c.doc_settings),
    'lead', json_build_object('first_name', l.first_name, 'last_name', l.last_name, 'email', l.email, 'phone', l.phone,
      'address', l.address, 'zip', l.zip, 'damage_type', l.damage_type, 'assigned_to', l.assigned_to, 'date_of_loss', l.date_of_loss,
      'property_type', l.property_type, 'insurance_company', l.insurance_company, 'claim_number', l.claim_number,
      'policy_number', l.policy_number, 'adjuster_name', l.adjuster_name, 'adjuster_phone', l.adjuster_phone,
      'adjuster_email', l.adjuster_email, 'tpa', l.tpa),
    'estimate', case when e.id is null then null else json_build_object('estimate_no', e.estimate_no, 'title', e.title, 'total', e.total,
      'created_at', e.created_at, 'status', e.status) end,
    'moisture', (select coalesce(json_agg(json_build_object('room', m.room, 'location', m.location, 'material', m.material,
      'reading', m.reading, 'dry_standard', m.dry_standard, 'taken_at', m.taken_at) order by m.taken_at desc), '[]'::json)
      from (select * from moisture_readings where lead_id = d.lead_id order by taken_at desc limit 40) m),
    'atmosphere', (select coalesce(json_agg(json_build_object('location', a.location, 'temp_f', a.temp_f, 'rh', a.rh,
      'gpp', a.gpp, 'taken_at', a.taken_at) order by a.taken_at desc), '[]'::json)
      from (select * from atmospheric_readings where lead_id = d.lead_id order by taken_at desc limit 20) a),
    'equipment', (select coalesce(json_agg(json_build_object('equipment', q.equipment, 'quantity', q.quantity, 'room', q.room,
      'placed_on', q.placed_on, 'removed_on', q.removed_on) order by q.placed_on), '[]'::json) from job_equipment q where q.lead_id = d.lead_id),
    'signature', case when s.id is null then null else json_build_object('action', s.action, 'signer_name', s.signer_name,
      'signer_email', s.signer_email, 'initials', s.initials, 'signature_png', s.signature_png, 'reason', s.reason,
      'customer_values', s.customer_values, 'created_at', s.created_at) end);
end $$;

-- Company view (portal): row-level security decides access
create or replace function document_for_staff(doc uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare d job_documents;
begin
  select * into d from job_documents where id = doc;
  if d.id is null or not (is_staff() or d.company_id in (select my_company_ids())) then return json_build_object('error', 'Document not found.'); end if;
  return document_context(d);
end $$;

-- Customer view: by link code only
create or replace function document_for_signing(t uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare d job_documents;
begin
  select * into d from job_documents where public_token = t;
  if d.id is null or d.status in ('void','draft') then return json_build_object('error', 'This document link is not valid.'); end if;
  return document_context(d);
end $$;

create or replace function sign_document(t uuid, signer text, signer_email text, sig text, initials text, answers jsonb, agree boolean) returns json
language plpgsql security definer set search_path = public as $$
declare d job_documents; snap json; hdr json; newstage text;
begin
  if not coalesce(agree, false) then return json_build_object('error', 'Please check the box to agree.'); end if;
  if length(trim(coalesce(signer, ''))) < 2 then return json_build_object('error', 'Please type your full name.'); end if;
  if sig is null or sig !~ '^data:image/png;base64,' or length(sig) < 500 or length(sig) > 600000 then
    return json_build_object('error', 'Please draw your signature.'); end if;
  select * into d from job_documents where public_token = t for update;
  if d.id is null or d.status in ('void','draft') then return json_build_object('error', 'This document link is not valid.'); end if;
  if d.status = 'signed' then return json_build_object('ok', true, 'already', true); end if;
  if d.status = 'declined' then return json_build_object('error', 'This document was declined. Contact the company for a new one.'); end if;
  snap := document_context(d);
  begin hdr := current_setting('request.headers', true)::json; exception when others then hdr := null; end;
  insert into document_signatures (document_id, company_id, action, signer_name, signer_email, initials, signature_png, customer_values, snapshot, ip, user_agent)
  values (d.id, d.company_id, 'signed', trim(signer), nullif(trim(coalesce(signer_email,'')), ''), left(nullif(trim(coalesce(initials,'')), ''), 6), sig,
          coalesce(answers, '{}'::jsonb), snap::jsonb, split_part(coalesce(hdr ->> 'x-forwarded-for', ''), ',', 1), left(coalesce(hdr ->> 'user-agent', ''), 300));
  update job_documents set status = 'signed', signed_at = now(), signer_name = trim(signer) where id = d.id;
  newstage := case when d.kind in ('eswa_residential','eswa_commercial','eswa_tpa','repair_contract') then 'won'
                   when d.kind = 'certificate_satisfaction' then 'completed' else null end;
  if newstage = 'won' then
    update leads set stage = 'won' where id = d.lead_id and stage in ('new','contacted','inspection_scheduled','estimate_sent');
  elsif newstage = 'completed' then
    update leads set stage = 'completed' where id = d.lead_id and stage in ('new','contacted','inspection_scheduled','estimate_sent','won','in_progress');
  end if;
  insert into lead_activities (lead_id, kind, body, author_email)
  values (d.lead_id, 'system', d.title || ' signed by ' || trim(signer), 'customer');
  return json_build_object('ok', true);
end $$;

create or replace function decline_document(t uuid, signer text, why text) returns json
language plpgsql security definer set search_path = public as $$
declare d job_documents;
begin
  select * into d from job_documents where public_token = t for update;
  if d.id is null or d.status in ('void','draft','signed','declined') then return json_build_object('error', 'This document can no longer be declined.'); end if;
  insert into document_signatures (document_id, company_id, action, signer_name, reason, snapshot)
  values (d.id, d.company_id, 'declined', coalesce(nullif(trim(signer),''), 'Customer'), left(why, 1000), document_context(d)::jsonb);
  update job_documents set status = 'declined' where id = d.id;
  insert into lead_activities (lead_id, kind, body, author_email)
  values (d.lead_id, 'system', d.title || ' declined' || coalesce(': ' || nullif(trim(why),''), ''), 'customer');
  return json_build_object('ok', true);
end $$;

-- Copy the starter library into a company (skips ones it already has)
create or replace function copy_doc_library(cid uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not (is_staff() or cid in (select my_company_ids()) or auth.role() = 'service_role') then raise exception 'Not allowed'; end if;
  insert into doc_templates (company_id, kind, name, body, company_signs, sort, library_key)
  select cid, t.kind, t.name, t.body, t.company_signs, t.sort, t.library_key from doc_templates t
  where t.company_id is null and not t.archived
    and not exists (select 1 from doc_templates x where x.company_id = cid and x.library_key = t.library_key);
  get diagnostics n = row_count; return n;
end $$;

revoke execute on function document_context(job_documents) from public, anon, authenticated;
grant execute on function document_for_staff(uuid), copy_doc_library(uuid) to authenticated;
grant execute on function document_for_signing(uuid) to anon, authenticated;
grant execute on function sign_document(uuid, text, text, text, text, jsonb, boolean) to anon, authenticated;
grant execute on function decline_document(uuid, text, text) to anon, authenticated;

select 'documents ready' as result;
