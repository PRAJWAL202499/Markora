# Markora — two-person starter pack
This is a documentation scaffold, not implemented software. Put the contents in one fresh GitHub repository. Both developers start from the same commit. V4.1 is the requirements authority; the Markdown contract specifies proposed technical defaults for joint approval before coding.

## Start together (first 30 minutes)
1. Create a private repository, commit this pack to main, invite teammate. Both clone it.
2. Read this README, AGENTS.md, docs/CONTEXT.md, docs/API_CONTRACT.md and docs/DATABASE.md together. Read V4.1 once; resolve contract decisions marked proposed. Commit accepted contract before feature coding.
3. Developer A branches `backend-foundation`; developer B branches `client-foundation`. A works only in backend/ and database migrations under backend/. B works only in web/ and mobile/. Both start immediately: B uses the contract's example responses as temporary fixtures. No frontend dependency on a running API at first.
4. Open Codex in repo root. A: paste the first task from docs/WORK_SPLIT.md with instruction to read backend/AGENTS.md. B: paste first client task with instruction to read web/AGENTS.md and mobile/AGENTS.md. DeepSeek or other agents must be told explicitly to read these files if their harness does not load them.
5. Commit small completed tasks, update own progress log, open pull requests. Merge backend/client slices daily, pull main before starting next task. Do not edit shared contract without joint agreement.

## Git commands (PowerShell or Git Bash)
`git clone <repository-url>`; `cd <repo-folder>`; `git switch -c backend-foundation` (B uses client-foundation). After work: `git add <owned-paths>`; `git commit -m "Implement ..."`; `git push -u origin <branch>`. Open PR on GitHub. After merge: `git switch main`; `git pull --ff-only`; create next branch. Never force-push main. Never commit .env, credentials, generated password spreadsheets or real employee data.

## Files
- AGENTS.md: shared instructions for every agent.
- backend/AGENTS.md: developer A instructions; web/AGENTS.md and mobile/AGENTS.md: developer B instructions.
- docs/CONTEXT.md: small canonical project summary and current contract decisions.
- docs/API_CONTRACT.md: shared HTTP routes, payloads and business rules; proposed until both approve.
- docs/DATABASE.md: logical schema and constraints; A implements migrations.
- docs/WORK_SPLIT.md: parallel tasks and integration gates.
- backend/PROGRESS.md, web/PROGRESS.md: independent handoff logs (web log also covers mobile).
- docs/Markora_V4.1_Detailed_Specification.docx: full requirements, unchanged.

For each new agent session: read root AGENTS, relevant nested AGENTS, CONTEXT and both short progress logs; read only relevant contract/schema sections. Inspect targeted files as needed; don't scan the whole repository by default. This reduces repeated context, not a guaranteed quota saving. Code and tests are authoritative for implementation state; logs must reflect actual verified results. No implementation exists in this pack.
