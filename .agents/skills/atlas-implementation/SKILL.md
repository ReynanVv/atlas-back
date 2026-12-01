---
name: atlas-implementation
description: Implement Atlas backend features and bug fixes when a task changes Express routes, PostgreSQL persistence, authentication, permissions, workout/session behavior, integrations, or tests.
---

Read `AGENTS.md`, `PRODUCT.md`, and relevant architecture docs first.

1. Extract acceptance criteria and affected HTTP contracts.
2. Identify actor, active role, ownership boundary, and relationship requirements for every changed route.
3. Search existing routes/helpers before adding duplicate behavior.
4. Keep SQL parametrized and preserve transaction boundaries.
5. Preserve historical workout/session/message data unless the product explicitly requires deletion.
6. Treat schema changes as additive unless a migration is explicitly planned.
7. Add deterministic tests for new rules and regression tests for bugs.
8. Run `npm run verify`.
9. Report changed files, API/schema impact, tests, and any runtime checks not performed.

Do not merge, deploy, change Render secrets, reset production data, or perform destructive database operations.
