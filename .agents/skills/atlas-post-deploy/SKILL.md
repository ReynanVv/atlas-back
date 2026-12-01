---
name: atlas-post-deploy
description: Validate an Atlas backend release after deployment to Render, using GitHub and Render data when available; trigger after main changes, failed deploys, production incidents, or release verification requests.
---

Determine the expected Git commit first.

Validate:
1. GitHub CI for the exact commit succeeded.
2. Render deploy references the same commit.
3. Do not call the release live while queued, build_in_progress, update_in_progress, failed, or canceled.
4. Confirm the exact revision is live.
5. Inspect startup logs for crashes, schema errors, missing secrets, dependency/runtime errors, and restarts.
6. Confirm health endpoint behavior when accessible.
7. Inspect recent 5xx/error logs when available.
8. For auth/schema changes, specifically look for regressions in login/session startup and schema initialization.

Never print environment-variable values, database URLs, credentials, or tokens. Never trigger rollback, redeploy, secret changes, or database mutation without explicit human approval.
