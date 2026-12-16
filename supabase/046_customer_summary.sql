-- Script 46: customer counts for the Customers tab, worked out in the database
-- The portal now loads one page of customers at a time, so the totals come from here instead of from the whole list.

create index if not exists customers_co_type_idx on customers (company_id, type);
create index if not exists customers_co_vertical_idx on customers (company_id, vertical);
create index if not exists customers_co_name_idx on customers (company_id, name, id);

create or replace function customer_summary(cid uuid) returns json
language sql stable security invoker set search_path = public as $$
  with c as (select id, type, vertical, total_sales, lower(email) as e,
                    right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) as p
               from customers where company_id = cid),
       l as (select id, customer_id, lower(email) as e,
                    right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) as p
               from leads where company_id = cid),
       m as (select c.id as cust, l.id as lead from c join l on l.customer_id = c.id
             union select c.id, l.id from c join l on c.e <> '' and l.e = c.e
             union select c.id, l.id from c join l on length(c.p) = 10 and l.p = c.p)
  select json_build_object(
    'total',      (select count(*) from c),
    'commercial', (select count(*) from c where type = 'commercial'),
    'sales',      (select coalesce(sum(total_sales), 0) from c),
    'repeat',     (select count(*) from (select cust from m group by cust having count(*) > 1) r),
    'verticals',  (select coalesce(json_agg(v order by v), '[]'::json) from (select distinct vertical as v from c where vertical is not null) d)
  );
$$;
grant execute on function customer_summary(uuid) to authenticated;

select 'ready' as customer_summary;
