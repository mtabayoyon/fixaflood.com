-- FixAFlood: job packages. Pick finished documents and photos on a job and email them together (customer, adjuster, anyone),
-- as one link to a view-only page. Documents in a package can be viewed and printed there, never signed.
-- Run in Supabase > SQL Editor after 032. Safe to re-run.

create table if not exists job_packages (
  id uuid primary key default gen_random_uuid(),
  token uuid not null default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  title text not null default 'Job documents',
  message text,
  document_ids uuid[] not null default '{}',
  photo_ids uuid[] not null default '{}',
  sent_to text, created_by text,
  views int not null default 0, last_viewed_at timestamptz,
  expires_at timestamptz not null default now() + interval '180 days',
  created_at timestamptz default now()
);
create unique index if not exists job_packages_token_idx on job_packages (token);
create index if not exists job_packages_lead_idx on job_packages (lead_id, created_at desc);
alter table job_packages enable row level security;
drop trigger if exists job_packages_company on job_packages;
create trigger job_packages_company before insert or update of lead_id on job_packages for each row execute function set_company_from_lead();
drop policy if exists "Company and staff manage" on job_packages;
create policy "Company and staff manage" on job_packages for all to authenticated
  using (is_staff() or company_id in (select my_company_ids()))
  with check (is_staff() or lead_id in (select id from leads where company_id in (select my_company_ids())));

-- Everything the package page shows (called by the send-estimate function with the package link code)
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
    'documents', (select coalesce(json_agg(document_context(d) order by d.created_at), '[]'::json) from job_documents d
                  where d.id = any(k.document_ids) and d.lead_id = k.lead_id and d.status <> 'void'),
    'photos', (select coalesce(json_agg(json_build_object('path', p.path, 'room', p.room, 'caption', p.caption, 'created_at', p.created_at) order by p.room nulls last, p.created_at), '[]'::json)
               from job_photos p where p.id = any(k.photo_ids) and p.lead_id = k.lead_id));
end $$;
revoke execute on function package_for_view(uuid) from anon, authenticated, public;

-- Drying Report: take the "(default)" note off the report wording (templates and reports already created)
update doc_templates set body = replace(body, 'Readings marked "(default)" are starting values set when the job was opened, not meter readings. ', '')
where body like '%Readings marked "(default)"%';
update job_documents set body = replace(body, 'Readings marked "(default)" are starting values set when the job was opened, not meter readings. ', '')
where body like '%Readings marked "(default)"%' and status <> 'signed';

select 'ready' as job_packages;
