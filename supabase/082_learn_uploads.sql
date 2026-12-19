-- 082: FixAFlood Learn - direct video uploads (up to 50 MB) alongside YouTube/Vimeo links.
-- Files go to the public "learn-videos" storage bucket through a one-time signed upload link from the learn function.
-- The browser also sends ~6 still frames so the AI review can see what's in the video.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('learn-videos', 'learn-videos', true, 52428800, array['video/mp4','video/quicktime','video/webm','video/x-m4v','image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 52428800, allowed_mime_types = excluded.allowed_mime_types;
alter table pro_videos add column if not exists frames jsonb;
select 'learn uploads ready' as status;
