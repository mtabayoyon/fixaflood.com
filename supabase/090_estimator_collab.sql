-- 090: restoration companies share a job with an estimator on the platform; it arrives as a lead in the
-- estimator's workspace with the job package (photos, documents, estimates). Both sides message on it,
-- and the estimator sends the finished estimate back into the restoration company's job.
create table if not exists estimate_collabs (
  id uuid primary key default gen_random_uuid(),
  from_company uuid not null references companies(id) on delete cascade,
  from_lead uuid not null references leads(id) on delete cascade,
  to_company uuid not null references companies(id) on delete cascade,
  to_lead uuid references leads(id) on delete set null,
  package_token text,
  status text not null default 'sent' check (status in ('sent','accepted','returned','declined','closed')),
  note text, created_by text, returned_estimate_id uuid, returned_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index if not exists estimate_collabs_from on estimate_collabs(from_lead);
create index if not exists estimate_collabs_to on estimate_collabs(to_lead);
alter table estimate_collabs enable row level security;
drop policy if exists collab_read on estimate_collabs;
create policy collab_read on estimate_collabs for select to authenticated
  using (is_staff() or from_company in (select my_company_ids()) or to_company in (select my_company_ids()));

create table if not exists collab_messages (
  id uuid primary key default gen_random_uuid(),
  collab_id uuid not null references estimate_collabs(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  author text, body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now());
create index if not exists collab_messages_c on collab_messages(collab_id, created_at);
alter table collab_messages enable row level security;
drop policy if exists collab_msg_read on collab_messages;
create policy collab_msg_read on collab_messages for select to authenticated
  using (is_staff() or exists (select 1 from estimate_collabs c where c.id = collab_id and (c.from_company in (select my_company_ids()) or c.to_company in (select my_company_ids()))));
select 'ok' as status;
-- names of the two companies on a shared job (members only see companies they collaborate with)
create or replace function company_names(ids uuid[]) returns table(id uuid, name text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name from companies c where c.id = any(ids) and (is_staff() or c.id in (select my_company_ids())
    or exists (select 1 from estimate_collabs x where (x.from_company = c.id and x.to_company in (select my_company_ids())) or (x.to_company = c.id and x.from_company in (select my_company_ids()))));
$$;
revoke execute on function company_names(uuid[]) from public, anon;
grant execute on function company_names(uuid[]) to authenticated;
select 'ok' as status;
