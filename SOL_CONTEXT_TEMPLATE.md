# Sol Context — Markora Web / Backend / QR

> Sol must update this file in the repository at the end of every prompt/phase. This is a concise state snapshot, not a chat transcript. Never store secrets or real employee data here.

## Locked product identity

- **Official product/service name:** Markora
- **Naming authority:** `BRAND_IDENTITY.md`
- **Rule:** Use exactly `Markora` for all user-facing product branding. Do not create alternate names, abbreviations, codenames, logos or taglines. Keep technical identifiers and source contracts stable.

## Current status

- **Last updated:** Not started
- **Current prompt / phase:** P00 — specification audit and fresh-workspace setup
- **Current branch / commit:** No Git repository yet / to be verified
- **Overall state:** Specification package supplied; application not yet implemented
- **Next action:** Read the full source package; P01 creates the app in this same workspace.

## Source-of-truth documents read

> In the generated handoff ZIP, unchanged source files are under `reference/`. In the original uploaded ZIP, most source files are at its root. Record the actual path Sol inspected.

| Source | Revision / state | Last re-read | Notes |
|---|---|---|---|
| `SOL_MASTER_IMPLEMENTATION_GUIDE.md` | User-specific instructions | Pending | |
| `reference/AGENTS.md` (or original ZIP `AGENTS.md`) | Uploaded Version 2.0 package | Pending | |
| `reference/architectur.md` (or original ZIP `architectur.md`) | Master architecture v2.0 | Pending | |
| `reference/original-architecture.txt` | Unmodified v1 historical source | Pending | |
| `reference/phases.md` (or original ZIP `phases.md`) | Uploaded Version 2.0 package | Pending | |
| `reference/api.md` (or original ZIP `api.md`) | Uploaded Version 2.0 package | Pending | |
| `reference/openapi.json` (or original ZIP `openapi.json`) | Uploaded Version 2.0 package | Pending | |
| `reference/routes.md` (or original ZIP `routes.md`) | Uploaded Version 2.0 package | Pending | |
| `reference/app.md` / `reference/hardware.md` (or original ZIP root copies) | External-client integration references | Pending | |

## Codebase / workspace baseline

- Workspace is the extracted handoff package itself; no separate application repository is required.
- `reference/` is read-only architecture and contract material.
- Application source exists yet: No / To be verified
- Existing project structure (after P01):
- Existing apps/modules:
- Existing database/migrations:
- Existing tests/scripts:
- Existing Vercel/Supabase/Dropbox configuration:
- Existing user changes preserved:
- Deliberately removed files left removed; do not guess missing names:
- What is complete already:
- What is partial/broken/missing:

## Locked scope

- Owned: `apps/api`, `apps/web`, contracts, database/infrastructure, tests, QR display/pairing, Dropbox archive and retention.
- Not owned: Flutter employee app and ESP32/R307 firmware (friends own these); maintain their API contracts and fixtures only.
- Removed permanently: GPS/geofencing/location checks and all image/selfie/face/evidence verification.
- Kept: QR-based mobile punch proof, P-256 device signing, explicit IN/OUT state machine, separate signed fingerprint-terminal integration, review/correction semantics.
- Deployment target: Vercel Node Functions + React/Vite static site, Supabase PostgreSQL, private Dropbox CSV archives.

## Completed work by prompt

| Prompt | Result | Files/modules changed | Evidence |
|---|---|---|---|
| P00 | Not started | | |
| P01 | Not started | | |
| P02 | Not started | | |
| P03 | Not started | | |
| P04 | Not started | | |
| P05 | Not started | | |
| P06 | Not started | | |
| P07 | Not started | | |
| P08 | Not started | | |
| P09 | Not started | | |
| P10 | Not started | | |

## Current architecture / contract revisions

- Active architecture document:
- OpenAPI version/revision:
- API base path:
- DB migration head:
- Generated routes revision:
- Important schema changes:
- `docs/decisions.md` entries:

## Verification evidence

| Command / test | Date | Result | Notes |
|---|---|---|---|
| | | Not run | |

### Known failing tests / unresolved defects

- None recorded yet.

### Tests not run and why

- None recorded yet.

## Security, data and operations gates

- Secrets configured (names only; never values):
- Dropbox OAuth connected: No / Not verified
- Vercel deployment: Not deployed
- Supabase deployment: Not deployed
- Archive upload/verification: Not tested
- Seven-day purge: Not tested; do not run on production without explicit authorization
- Backup/restore drill: Not tested
- Hardware integration: External / not verified
- Mobile integration: External / not verified

## Decisions and blockers

| ID | Decision/blocker | Owner | Status | Affected files/contracts |
|---|---|---|---|---|

## Next step

- **Next prompt ID:** P00
- **Concrete action:** Read the full source package, record the no-app baseline and produce the P01-P10 gap matrix. P01 creates the app in this same workspace.
- **Acceptance gate:** The source documents, honest initial workspace state, deliberate removals, contract conflicts and next safe implementation action are recorded with evidence.

## Short history

- Initial template created. No implementation claims have been made.
