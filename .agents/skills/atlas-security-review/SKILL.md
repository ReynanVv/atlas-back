---
name: atlas-security-review
description: Perform a security review of Atlas backend changes when a pull request touches routes, authentication, authorization, SQL, uploads, dependencies, Render configuration, CORS, sessions, or destructive operations.
---

Review independently and do not modify files unless explicitly asked for a fix.

For every changed or newly reachable endpoint, verify:
- authentication requirement;
- role authorization;
- object ownership or trainer-student linkage;
- safe handling of IDs supplied by the client;
- SQL parameterization;
- input size/type limits;
- rate limiting where abuse matters;
- no secret, token, password, connection string, or sensitive data disclosure;
- production CORS remains restricted;
- demo/debug routes remain disabled in production;
- destructive operations cannot be triggered anonymously or accidentally;
- uploads validate size and type;
- dependency/config changes do not weaken production safeguards.

Check for IDOR, privilege escalation, brute force, credential leakage, unsafe reset/delete behavior, and security regressions hidden behind legacy routes.

Classify findings as critical, high, medium, or low. Cite concrete file paths and evidence. If there are no material findings, explicitly say so.
