-- 062: admin Reviews tab for directory profile reviews, plus company "report this review" flag
alter table public.profile_reviews add column if not exists flagged boolean not null default false;
alter table public.profile_reviews add column if not exists flag_reason text;
drop policy if exists "staff read profile_reviews" on public.profile_reviews;
create policy "staff read profile_reviews" on public.profile_reviews for select to authenticated using (is_staff());
drop policy if exists "staff update profile_reviews" on public.profile_reviews;
create policy "staff update profile_reviews" on public.profile_reviews for update to authenticated using (is_staff()) with check (is_staff());
select count(*) as reviews from public.profile_reviews;
