-- 077: business plan creator in Game Plan. Answers and section drafts live with the company's plan.
alter table gp_plan add column if not exists bplan jsonb not null default '{}'::jsonb;
