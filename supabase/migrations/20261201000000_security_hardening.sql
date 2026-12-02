-- Security hardening (security review, Dec 2026)
--
-- 1. authors: deleting orphaned authors was allowed for role `public`, i.e. anyone
--    with the anon key, without signing in. Restrict it to signed-in users.
-- 2. new_releases: any signed-in user could insert/update/delete every row. Nothing
--    in the app writes this table; the check-releases edge function uses the
--    service role, which bypasses RLS. Drop the write policy entirely.
-- 3. rls_auto_enable(): SECURITY DEFINER event-trigger function exposed via RPC to
--    anon/authenticated (Supabase advisor 0028/0029). Event-trigger functions can't
--    be called directly, but revoke EXECUTE so it isn't part of the API surface.

drop policy if exists "Users can delete orphaned authors" on public.authors;
create policy "Users can delete orphaned authors"
  on public.authors for delete to authenticated
  using (not exists (select 1 from public.book_authors where book_authors.author_id = authors.id));

drop policy if exists "authenticated write" on public.new_releases;

revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
