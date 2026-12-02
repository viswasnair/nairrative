-- check-releases now rejects callers that don't present the service-role key.
-- The weekly pg_cron job reads that key from Vault (secret name: service_role_key)
-- and sends it as a bearer token. pg_net was also missing, so the job had been
-- failing silently before this change.
--
-- One-time manual step (the key never goes in the repo): in the Supabase SQL editor,
--   select vault.create_secret('<legacy service_role key>', 'service_role_key');

create extension if not exists pg_net;

select cron.alter_job(
  1,
  command := $cmd$
  select net.http_post(
    url := 'https://nhcmtjmqpahlrvbcyksl.supabase.co/functions/v1/check-releases',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{}'::jsonb
  );
  $cmd$
);
