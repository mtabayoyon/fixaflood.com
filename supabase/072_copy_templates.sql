-- 072: copy estimate templates from one company to another (re-run safe).
-- Used to give Allied's other branches (Reno, Utah, Eugene) the same Water, Recon,
-- Contents, Enviro and Other templates Allied Restoration Company uses.
-- Skips DIY templates (every company already gets those) and archived ones,
-- and skips any template code the target company already has.
create or replace function copy_estimate_templates(src uuid, dst uuid) returns int
language plpgsql security definer set search_path = public as $$
declare t record; nid uuid; n int := 0;
begin
  for t in select * from estimate_templates
           where company_id = src and not archived and code not like 'DIY-%' order by sort, profit_center, name loop
    if exists (select 1 from estimate_templates where company_id = dst and code = t.code) then continue; end if;
    insert into estimate_templates (company_id, code, profit_center, name, description, sort)
      values (dst, t.code, t.profit_center, t.name, t.description, t.sort) returning id into nid;
    insert into estimate_template_lines (template_id, seq, section, item_code, description, unit, qty_formula, default_price, note)
      select nid, seq, section, item_code, description, unit, qty_formula, default_price, note
      from estimate_template_lines where template_id = t.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function copy_estimate_templates(uuid, uuid) from public, anon, authenticated;

select c.name, copy_estimate_templates(
  (select id from companies where name = 'Allied Restoration Company' order by created_at limit 1), c.id) as copied
from companies c
where c.name like 'Allied Restoration Company %';
