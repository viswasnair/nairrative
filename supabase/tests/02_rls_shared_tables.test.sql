-- RLS tests for shared lookup tables: genres, authors, new_releases
-- Run with: npm run test:db  (requires supabase link to the dev project)
--
-- RLS posture (matches production after 20261201000000_security_hardening.sql):
--   genres       — SELECT: public; INSERT: authenticated; no UPDATE/DELETE policy
--   authors      — SELECT: public; INSERT: authenticated;
--                  UPDATE: scoped to authors linked to the caller's own books;
--                  DELETE: authenticated, orphaned authors only
--   new_releases — SELECT: public; no write policy (edge function uses service role)
-- Anonymous visitors can read everything above and change nothing.

BEGIN;
SELECT plan(10);

-- Fixture rows, created as the table owner before switching roles
INSERT INTO public.authors (name) VALUES ('__pgtap_orphan_author__');
INSERT INTO public.genres (name, color, sort_order) VALUES ('__pgtap_genre__', '#ffffff', 999);

SET LOCAL role TO anon;

-- ── genres ────────────────────────────────────────────────────────────────────
SELECT lives_ok(
  $$SELECT * FROM public.genres LIMIT 1$$,
  'anon: SELECT from genres is allowed'
);
SELECT throws_ok(
  $$INSERT INTO public.genres (name, color, sort_order) VALUES ('__pgtap_anon_genre__', '#000000', 1000)$$,
  '42501', NULL,
  'anon: INSERT into genres is rejected'
);
UPDATE public.genres SET color = '#000000' WHERE name = '__pgtap_genre__';
SELECT is(
  (SELECT color FROM public.genres WHERE name = '__pgtap_genre__'),
  '#ffffff',
  'anon: UPDATE on genres affects 0 rows'
);

-- ── authors ───────────────────────────────────────────────────────────────────
SELECT lives_ok(
  $$SELECT * FROM public.authors LIMIT 1$$,
  'anon: SELECT from authors is allowed'
);
SELECT throws_ok(
  $$INSERT INTO public.authors (name) VALUES ('__pgtap_anon_author__')$$,
  '42501', NULL,
  'anon: INSERT into authors is rejected'
);
DELETE FROM public.authors WHERE name = '__pgtap_orphan_author__';
SELECT is(
  (SELECT count(*)::int FROM public.authors WHERE name = '__pgtap_orphan_author__'),
  1,
  'anon: DELETE of an orphaned author affects 0 rows (policy is authenticated-only)'
);

-- ── new_releases ──────────────────────────────────────────────────────────────
SELECT lives_ok(
  $$SELECT * FROM public.new_releases LIMIT 1$$,
  'anon: SELECT from new_releases is allowed'
);
SELECT throws_ok(
  $$INSERT INTO public.new_releases (title, author) VALUES ('__pgtap_release__', 'x')$$,
  '42501', NULL,
  'anon: INSERT into new_releases is rejected'
);

RESET role;
SELECT is(
  (SELECT count(*)::int FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'new_releases' AND cmd <> 'SELECT'),
  0,
  'new_releases has no write policies'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.rls_auto_enable()', 'EXECUTE'),
  'anon cannot execute rls_auto_enable()'
);

SELECT * FROM finish();
ROLLBACK;
