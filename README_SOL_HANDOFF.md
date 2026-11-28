# Markora — Sol Web / Backend / QR Handoff Package

This ZIP is the **starting workspace and specification package** for a new implementation. It contains the architecture, API contracts, references, master implementation guide, context template and staged prompts. It does **not** contain a runnable application yet: there is no `apps/api`, `apps/web`, package manifest, migration set or deployed database in this package. Sol must create those during implementation.

## Start here — no existing project directory is required

1. Extract this ZIP.
2. In Codex, open the extracted `SOL_WEB_BACKEND_QR_HANDOFF` folder itself as the workspace. Do not create another application directory and do not open only the `reference/` folder.
3. Open `SOL_MASTER_IMPLEMENTATION_GUIDE.md` and `SOL_PROMPT_SEQUENCE.md` in that workspace.
4. Give Sol **P00 first**, then P01 through P10 one at a time. P00 is written for this fresh-workspace situation. P01 creates the actual web/API monorepo inside this same folder.
5. Sol must leave `reference/` read-only. It must create the application folders and source files alongside `reference/`, not inside it.
6. Sol must update `docs/SOL_CONTEXT.md` after every prompt and reread that file plus the actual code before the next prompt.

Do not copy this package into another existing repository. Do not manually create the app folders before P01. Do not paste all prompts at once. A phase is not complete because Sol says it is complete; it must provide runnable implementation and test evidence.

## Expected workspace after implementation begins

```text
SOL_WEB_BACKEND_QR_HANDOFF/
├── SOL_MASTER_IMPLEMENTATION_GUIDE.md
├── SOL_CONTEXT_TEMPLATE.md
├── SOL_PROMPT_SEQUENCE.md
├── README_SOL_HANDOFF.md
├── reference/                 # original source material; read-only
├── docs/                      # Sol creates context, decisions, runbooks
├── apps/
│   ├── api/                   # Express + TypeScript backend
│   └── web/                   # React/Vite admin + QR display
├── packages/
│   └── contracts/             # shared schemas/types/OpenAPI
├── database/                  # Sol creates migrations/scripts as designed
├── package.json               # Sol creates workspace root manifest
├── lockfile                   # Sol creates for chosen package manager
└── vercel.json                # Sol creates deployment config
```

The exact final layout must remain consistent with the Version 2.0 architecture and be documented by Sol; this is an orientation diagram, not permission to ignore source-defined paths.

## Locked product name

The product/service name is finalized as **Markora**. `BRAND_IDENTITY.md` is the naming authority. Sol must use Markora consistently in all user-facing branding and must not invent or use another product name. This does not change technical identifiers or the Version 2.0 architecture.

## Package contents

- `BRAND_IDENTITY.md` — locked product name and mandatory naming rules for Markora.
- `SOL_MASTER_IMPLEMENTATION_GUIDE.md` — implementation boundary, architecture invariants, authorised removals, deployment, Dropbox and retention rules, context protocol and acceptance criteria.
- `SOL_PROMPT_SEQUENCE.md` — staged copy/paste prompts P00–P10, from fresh-workspace audit to final handover.
- `SOL_CONTEXT_TEMPLATE.md` — starter template for `docs/SOL_CONTEXT.md`.
- `reference/` — unchanged source specs, API/OpenAPI, client contracts, test vectors, original README and original prompt input.

## Implementation ownership

Sol implements the React/Vite admin and QR-display website, TypeScript/Express backend, Supabase/PostgreSQL integration, private Dropbox CSV archive, seven-day live detail retention, deployment and cross-client backend contracts. The Flutter employee app and ESP32/R307 firmware remain assigned to the other team members. Sol must keep their contracts compatible but must not implement those clients.

## Authorised product changes

The explicitly authorised product changes are limited to removing GPS/geofencing/location and all image/selfie/face/evidence verification; deploying the web/API on Vercel with Supabase PostgreSQL; uploading one verified daily per-outlet attendance CSV to private Dropbox; and purging only eligible attendance detail older than the seven-day live window after archive verification. All other Version 2.0 design rules remain in force.
