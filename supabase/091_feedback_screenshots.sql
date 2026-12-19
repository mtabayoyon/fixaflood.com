-- 091: screenshots on suggestions (portal "Suggest a feature" and the site-wide "Suggest an idea").
-- Private bucket: only the FixAFlood team sees them, through short-lived signed links.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('feedback-shots', 'feedback-shots', false, 8388608, array['image/png','image/jpeg','image/webp','image/gif'])
on conflict (id) do update set public = false, file_size_limit = 8388608, allowed_mime_types = array['image/png','image/jpeg','image/webp','image/gif'];
alter table portal_feedback add column if not exists shots text[] not null default '{}';
select 'ok' as status;
