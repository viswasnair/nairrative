# Nairrative — Pending Tasks

Tasks are added here as they come up in chat. Completed tasks are removed.

## Pending

- [ ] Add the legacy service_role key to Supabase Vault as `service_role_key` so the weekly check-releases cron can authenticate (see supabase/migrations/20261201000100_check_releases_cron_auth.sql)
- [ ] Delete the retired `enrich-books` edge function in the Supabase dashboard
- [ ] Fix pre-existing `npm run type:check` error in src/lib/auth.js (onAuthStateChange callback type after supabase-js update)
- [ ] Support for multiple users
- [ ] Push content to AWS infrastructure (fully AWS-native)
  - Depends on: Multi-user data model design (authors/genres ownership decision)
  - Note: Global rate limiting and security event logging should be solved in AWS (API Gateway + CloudWatch), not before
  - DB: Migrate from Supabase to Aurora PostgreSQL; replace Supabase Auth with Cognito
  - [ ] Containerize the API proxy (`api/claude.js` → Express app) and frontend for AWS deployment (ECS/App Runner + S3/CloudFront)
- [ ] Support for movies
- [ ] Relationship graph chart
---

## How this works
- New requests from chat are logged here under **Pending**.
- When a task is done, it is removed from this file.
- Review this file any time to see what's outstanding.
