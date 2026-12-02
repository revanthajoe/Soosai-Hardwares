# Security rotation runbook (Phase A)

Everything here is done in the Supabase / Render / Vercel / GitHub dashboards or the Supabase SQL editor.
**Order matters.** The restrict migration must run only after Render holds the real server-side key, otherwise
every admin write breaks. Never paste real keys or passwords into chat, commits or logs.

What leaked (permanent in public git history, so rotation is the only fix):
- Supabase publishable key `sb_publishable_2FRROf…` (commit `49cd5f9`).
- Old hardcoded admin credentials (removed in `b06b12a`); the app used to seed a DB admin with them on every boot.

---

## Step 0 – Baseline (read-only)

1. Supabase SQL editor:
   ```sql
   select tablename, policyname, cmd, roles from pg_policies where schemaname = 'public' order by 1, 2;
   select id, username, role, created_at from users;      -- never select the password column
   select proname from pg_proc where proname = 'increment_analytics';
   ```
   Note any INSERT/UPDATE/DELETE policy that lists `anon` or `authenticated`.
2. Render → Environment: what does `SUPABASE_SERVICE_KEY` hold?
   - New style: must start with `sb_secret_`. `sb_publishable_…` is **wrong**.
   - Legacy JWT: decode the middle segment locally (e.g. `node -e "console.log(JSON.parse(Buffer.from(process.argv[1].split('.')[1],'base64url')))" <key>`); `role` must be `service_role`, not `anon`.
3. Baseline probe with the OLD publishable key (from `backend/`, URL is read from `backend/.env`):
   ```bash
   PROBE_KEY='<old publishable key>' node scripts/probeSupabaseRls.js
   ```
   `VULNERABLE` lines = the permissive policies are live. `DENIED` = already locked. Exit code 1 means exposed.

## Step 1 – New server key and secrets (one Render deploy)

1. Supabase → Project Settings → API Keys: create a new **secret key** (or copy the legacy `service_role` key if the project hasn't migrated).
   Do **not** rotate the legacy JWT secret yet: that invalidates every key at once before Render has the replacement.
2. Generate secrets locally:
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # JWT_SECRET
   ```
   and a long random `ADMIN_PASSWORD` from a password manager.
3. Render → Environment: set `SUPABASE_SERVICE_KEY`, `JWT_SECRET`, `ADMIN_PASSWORD`. Leave `REQUIRE_SERVICE_ROLE` unset for this deploy.
4. Push the working tree to `main` (the release) and wait for Render to go Live. Everyone, including you, is logged out once.
5. Verify:
   - Render logs contain no `SECURITY WARNING … anon/publishable key`.
   - `GET https://soosai-hardwares.onrender.com/api/health?deep=1` returns 200.
   - Log in with the new password. Create, edit and delete a throwaway product, ad and category; submit a review.

## Step 2 – Enforce the key type

Render: set `REQUIRE_SERVICE_ROLE=true`, redeploy. A wrong key now stops the service at boot instead of silently degrading.

## Step 3 – Lock the database (only after Step 1 is verified)

Run in the Supabase SQL editor, **in this order** (read each file first):
1. `supabase/migrations/20260906000000_restrict_write_policies.sql` – drops every anon write policy.
2. `supabase/migrations/20260906000001_atomic_analytics_increment.sql` – only if Step 0 showed no `increment_analytics`.
3. `supabase/migrations/20261201000000_revoke_anon_rpc.sql` – removes anon access to the counter function.

Then re-run the Step 0 `pg_policies` query: **no** INSERT/UPDATE/DELETE policy may list `anon` or `authenticated`.
Re-test admin writes, a public review, and visit/order counters.
If something breaks, suspect the Render key first (Step 0 decode). To roll back, recreate only the specific policy you need; never re-grant anon broadly.

## Step 4 – Kill the leaked publishable key

- Supabase → API Keys: delete/revoke `sb_publishable_2FRROf…`. Create a new publishable key only if something needs it (the frontend no longer imports Supabase, so nothing does).
- Legacy-key projects: only now rotate the JWT secret / regenerate keys, immediately paste the new `service_role` into Render and redeploy (brief downtime; pick a quiet hour).
- Final probes:
  ```bash
  PROBE_KEY='<old key>' node scripts/probeSupabaseRls.js      # expect HTTP 401 / invalid key (rejected)
  PROBE_KEY='<current publishable key>' node scripts/probeSupabaseRls.js   # expect every line DENIED, exit code 0
  ```

## Step 5 – Admin account cleanup

Old DB admins may carry the historic password. Pick one:

- **Delete and let the app recreate** (env-credential login keeps working meanwhile):
  ```sql
  delete from users where role = 'admin';
  ```
  The next Render boot recreates one admin from `ADMIN_USERNAME` / `ADMIN_PASSWORD` (bcrypt-hashed) via `ensureDefaultAdmin`. Trigger a restart from Render.
- **Reset the hash in place:**
  ```bash
  node scripts/hashPassword.js        # hidden prompt, prints only the bcrypt hash
  ```
  ```sql
  update users set password = '<hash>' where username = '<admin username>';
  ```

Verify: the old username/password returns 401 on `POST /api/auth/login`; the new one returns 200.
Later option: once a DB admin exists, unset `ADMIN_USERNAME`/`ADMIN_PASSWORD` so no plaintext password lives in Render.

## Step 6 – 2FA and access review

For each of **GitHub, Render, Vercel, Supabase** (also Cloudinary and the Google account that owns Search Console):
- Enable an authenticator app or passkey; store recovery codes offline.
- Remove unknown collaborators, API tokens and deploy keys.
- GitHub extras: enable secret scanning and Dependabot alerts; revoke stale personal access tokens; check whether the repo is public.
- Optional: rotate the Cloudinary API secret now (update Render env, redeploy).

## Step 7 – Close out

Re-run the probe one last time and fill in the log below. Git history will still contain the old key and passwords; that is harmless once rotated, and rewriting history is optional and not a substitute.

## Checklist log

| Done | Item | Date |
|---|---|---|
| [ ] | Step 0 baseline recorded | |
| [ ] | Render uses secret/service_role key; redeployed | |
| [ ] | `REQUIRE_SERVICE_ROLE=true` | |
| [ ] | `20260906000000_restrict_write_policies.sql` applied | |
| [ ] | `20261201000000_revoke_anon_rpc.sql` applied | |
| [ ] | Leaked publishable key revoked; old-key probe rejected | |
| [ ] | Current-key probe: all DENIED | |
| [ ] | `ADMIN_PASSWORD` changed | |
| [ ] | `JWT_SECRET` rotated | |
| [ ] | Old DB admin reset/removed; old login returns 401 | |
| [ ] | 2FA: GitHub / Render / Vercel / Supabase | |
