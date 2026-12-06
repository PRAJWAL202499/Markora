# Parallel work — beginner-friendly
A = backend owner (you); B = web + mobile owner (teammate). Both use coding agents; neither needs to wait for the other's complete implementation. Target functional demo first. The split is proposed; mobile + web workload may need adjustment only by explicit agreement.

| Round | Developer A (backend) | Developer B (clients) | Integration gate |
|---|---|---|---|
| 1 | A1: scaffold Express, env, schema migrations, seeded test tenants, auth and scope tests | B1: scaffold React and Flutter, login/registration, dashboard shell, mock API client and employee page | login and tenant scope using real API |
| 2 | A2: outlets, shifts, calendars, employees, names-only import and credential generation | B2: employee/shift/outlet management, names-only upload, credential download, device approval UI | create employee and login on phone |
| 3 | A3: kiosk pairing, device proof, IN/OUT rules and transaction tests | B3: kiosk QR/countdown, Flutter device enrollment, QR scanner and attendance history | real phone IN/OUT, wrong-outlet rejection |
| 4 | A4: reviews, audit, dashboard bulk marking, reports and notifications | B4: review queue, correction UI, bulk holiday/ordinary marking, month-to-date reports and notifications | early/missing OUT resolution, reports recalculate |
| 5 | A5: Dropbox weekly/monthly exports, Brevo recovery, scheduler and deployment tests | B5: Dropbox/settings/recovery UI, integrate remaining endpoints, real-phone testing and demo polish | full demo, export retry, recovery, no fake success |

Each round: A supplies endpoint readiness, B integrates available endpoints; B can continue next mock-backed screen while A finishes. Daily merge and smoke test; no final-day big merge. On Dec 6 start round 1; aim for real QR flow by Dec 8–9, remaining features Dec 10, demo Dec 11. Schedule is ambitious, not a guarantee. If behind, report missing features honestly; do not remove security or claim mocks are production.

First prompts (copy separately):
A: "Read AGENTS.md, backend/AGENTS.md, docs/CONTEXT.md, docs/WORK_SPLIT.md and approved shared contract/schema. Implement A1 only. Create backend scaffold, migrations and scoped auth tests. Do not touch web/mobile. Run tests and update backend/PROGRESS.md. Stop."
B: "Read AGENTS.md, web/AGENTS.md, mobile/AGENTS.md, docs/CONTEXT.md, docs/WORK_SPLIT.md and approved API contract. Implement B1 only. Use clearly labeled development-only mock responses. Do not touch backend/schema. Run available checks and update web/PROGRESS.md. Stop."
Next prompts: replace A1/B1 with next task, specify expected gate, and use logs to resume. Keep tasks small, avoid refeeding whole documents into every prompt. Use separate Supabase development projects/local test DB if available; never test destructive changes on shared production. Agree migration version and shared staging env before integration. A owns migrations, B owns client integration; both review PRs.
