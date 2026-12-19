-- 087: site-wide suggestions (public pages) go into the same queue as portal suggestions.
alter table portal_feedback add column if not exists source text not null default 'portal';
select 'ok' as status;
