# Security hardening: staged rollout

Changes protect Google linking, legacy Google sessions, new password registrations, password reset, account-targeted rate limits shared in Postgres, connection pool and readiness, profile directory, avatar uploads and external media.

## Required secrets (configure in Render before coordinated release)
SMTP: ATLAS_SMTP_HOST, ATLAS_SMTP_PORT (465 implicit TLS or 587 STARTTLS), ATLAS_SMTP_USER, ATLAS_SMTP_PASSWORD, ATLAS_EMAIL_FROM. Provision verified sender/domain; do not commit values. Google remains available when SMTP is absent. Existing local users can verify ownership through password recovery; old local accounts are not automatically merged with Google. Existing Google accounts must login via Google again; legacy sessions no longer work.

Private object storage: ATLAS_S3_BUCKET, ATLAS_S3_REGION (AWS region or auto for R2), ATLAS_S3_ENDPOINT (HTTPS for R2; omit for AWS), ATLAS_S3_ACCESS_KEY_ID, ATLAS_S3_SECRET_ACCESS_KEY. Restrict credentials to avatar object prefix, deny public access and listing; require encryption, monitor storage and configure lifecycle for orphaned objects after reconciliation. No presigned/public avatar URLs; authenticated API checks owner, public profile, or active relationship. Existing base64 avatars are retained until replacement; migration should copy, verify and update each pointer, never delete legacy content before verification. Private assessment photo/video storage remains unchanged and needs an independent migration preserving explicit share authorization. No new uploads if storage isn't configured.

Deploy front/back together, configure Render headers on both sites, verify email delivery, login, invites, photo permissions, private media and CORS. Confirm old Google accounts can use Google; users without Google may use SMTP recovery. No automatic linking. Session duration 12h, front stores token per tab (no localStorage). HttpOnly first-party session requires shared application domain/reverse proxy; MFA remains separate. Existing legacy ControlFinance stays untouched pending migration; RLS, independent DB users and load-tested pagination for all remaining lists require separate schema/contract rollout. Do not run DAST on production.

Production deploy requires explicit approval and storage/SMTP configuration. No secrets, old media, or external resources changed by this PR.
