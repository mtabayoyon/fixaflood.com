-- FixAFlood: Part B repairs contract down payment becomes a fillable amount, so it can follow the
-- California limit ($1,000 or 10% of the contract price, whichever is less). Run after 016. Safe to re-run.
update doc_templates set body = replace(replace(body,
  'Due by date of execution of this Agreement: {{down_payment}}.', 'Due by date of execution of this Agreement: [[money:Down payment]].'),
  '| 1st payment: down payment, due upon signing of contract | {{down_payment}} |', '| 1st payment: down payment, due upon signing of contract | [[money:Down payment]] |')
where kind = 'repair_contract' and body like '%{{down_payment}}%';
update job_documents set body = replace(replace(body,
  'Due by date of execution of this Agreement: {{down_payment}}.', 'Due by date of execution of this Agreement: [[money:Down payment]].'),
  '| 1st payment: down payment, due upon signing of contract | {{down_payment}} |', '| 1st payment: down payment, due upon signing of contract | [[money:Down payment]] |')
where kind = 'repair_contract' and status = 'draft' and body like '%{{down_payment}}%';
select 'part b down payment ready' as result;
