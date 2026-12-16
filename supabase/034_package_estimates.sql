-- FixAFlood: estimates can go in a job package too (view only, with totals and the signature if signed).
-- Run in Supabase > SQL Editor after 033. Safe to re-run.
alter table job_packages add column if not exists estimate_ids uuid[] not null default '{}';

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
    'estimates', (select coalesce(json_agg(estimate_for_signing(e.public_token) order by e.created_at), '[]'::json) from estimates e
                  where e.id = any(k.estimate_ids) and e.lead_id = k.lead_id and e.status <> 'void'),
    'documents', (select coalesce(json_agg(document_context(d) order by d.created_at), '[]'::json) from job_documents d
                  where d.id = any(k.document_ids) and d.lead_id = k.lead_id and d.status <> 'void'),
    'photos', (select coalesce(json_agg(json_build_object('path', p.path, 'room', p.room, 'caption', p.caption, 'created_at', p.created_at) order by p.room nulls last, p.created_at), '[]'::json)
               from job_photos p where p.id = any(k.photo_ids) and p.lead_id = k.lead_id));
end $$;
revoke execute on function package_for_view(uuid) from anon, authenticated, public;
select 'ready' as package_estimates;
