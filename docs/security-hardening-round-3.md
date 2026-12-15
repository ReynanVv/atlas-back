# Security rollout — MFA, HTTPS mail, cookie sessions, scoped database and photos

The new controls are additive. Do not activate production configuration blindly.

## Object storage (Cloudflare R2)
Create a private bucket (e.g. atlas-media), disable public access/r2.dev, create an Object Read & Write token scoped only to that bucket. Set in Render API Environment, not Git:
ATLAS_S3_BUCKET, ATLAS_S3_REGION=auto, ATLAS_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com, ATLAS_S3_ACCESS_KEY_ID, ATLAS_S3_SECRET_ACCESS_KEY.
Do not copy credentials into chat or frontend builds. Use private bucket and least privilege; enable budget/usage monitoring. AWS S3 also supported.

After deployment with a compatible frontend: create and retrieve a disposable test avatar and private progress photo; verify unrelated accounts cannot fetch them in staging. Run `node scripts/migrate-photos.mjs` for counts only. On an approved backup, explicitly set ATLAS_PHOTO_MIGRATION_CONFIRM=backup-verified and run with --apply. Script is resumable, verifies uploaded bytes and MIME before swapping DB references, and does not update rows changed concurrently. Existing photos and videos remain readable until migration. Invalid legacy formats stay in Postgres. Back up before apply; reconcile orphan objects after interruption. Never execute on unconfirmed production database.

## HTTPS mail (Brevo or Resend)
For Brevo, use ATLAS_EMAIL_PROVIDER=brevo, ATLAS_BREVO_API_KEY and ATLAS_EMAIL_FROM (the verified sender email address, without a display name) exclusively in Render API. Brevo may temporarily substitute its own sending domain for an unauthenticated domain; confirm the actual sender and test delivery before depending on password recovery. Use a dedicated account/key and keep IP restrictions aligned with Render egress. Do not enable marketing tracking for security codes.

For Resend, use ATLAS_EMAIL_PROVIDER=resend, ATLAS_RESEND_API_KEY and ATLAS_EMAIL_FROM (verified sender/domain) in Render API. Mail is sent through HTTPS with a bounded timeout; no SMTP port is necessary. A verified sending domain is needed for normal recipients; test sender is not a production solution. SMTP remains supported for paid instances, but not required. Never put the API key in the frontend. Before publish, confirm signup/reset sends and receives codes for a test email. Codes are scoped to purpose, hashed with HMAC, short-lived, single-use and rate limited. Without email configuration, Google and existing password login still work; password signup/reset cannot send codes.

## MFA
Account Settings supports TOTP (manual secret in local authenticator). Authenticator secret is sealed with AES-256-GCM derived from stable SESSION_SECRET, bound to user ID. Preserve SESSION_SECRET; rotation needs a coordinated MFA secret re-encryption or recovery plan. Ten recovery codes are displayed once, stored only as HMAC digests, consumed atomically. Both login providers enforce MFA after primary credential validation. Signup remains unchanged. Enabling/disabling requires a session issued within ten minutes; disabling requires a valid factor. Enabling invalidates other sessions. Password reset does not remove MFA. Clock sync matters; one time step on either side accepted; replay disallowed.

## HttpOnly (optional)
Current separate onrender.com hosts remain in bearer mode, with 12h expiry and per-tab storage. Do not activate cookie mode until a same-site domain or same-origin proxy is provisioned and tested:
- set ATLAS_COOKIE_AUTH=true on backend and VITE_ATLAS_COOKIE_AUTH=true on frontend, VITE_API_URL to the HTTPS API domain;
- ATLAS_FRONT_ORIGINS must contain the exact trusted frontend origin(s), and update frontend CSP/connect-src and Google OAuth origins;
- backend issues __Host-atlas_session Secure HttpOnly SameSite=Strict cookie; no JS-readable credential in responses, no bearer fallback; credentials CORS + exact Origin validation for state changes.
Existing sessions will require sign-in; cookie mode is not deployed now.

## First RLS layer: progress records/media/goals
Migration migrations/20261215-progress-rls.sql is intentionally manual and transactional. It adds restrictive policies for a NOLOGIN/NOBYPASSRLS role, preserving owner access for legacy schema tasks and existing profile unlink logic. Apply only to verified staging DB first, then approved production with backup. DBA must grant atlas_progress_runtime membership to the actual backend runtime login. That role must own no protected tables and must not be a member of privileged roles. Set ATLAS_PROGRESS_RLS=true on backend only after migration/grant; startup verifies role and RLS status. Each progress request uses a transaction-local role and actor settings. Policies protect reads, writes and explicit sharing; route-level checks remain.

This is not global RLS and does not prevent an attacker controlling the database owner account or arbitrary SQL from choosing another actor context. Other modules and legacy administrative operations still use the main role. Complete database-wide isolation requires separate migration/admin and runtime principals, function/role design, and coverage for all business rules, not a blanket FORCE RLS switch.

## Release gate
Prior CI already passed; new commit must pass both PR CI checks including disposable PostgreSQL RLS tests. Review changes and configure provider before coordinated merge and deploy. No production secret change, bucket creation, DB migration, deploy or paid upgrade is authorized by this documentation.
