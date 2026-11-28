# Start here in Codex

1. Extract `SOL_WEB_BACKEND_QR_HANDOFF.zip`.
2. Open the extracted **`SOL_WEB_BACKEND_QR_HANDOFF` folder itself** in Codex. This folder is your starting workspace; you do not need an existing application directory.
3. Open `BRAND_IDENTITY.md`, `SOL_MASTER_IMPLEMENTATION_GUIDE.md` and `SOL_PROMPT_SEQUENCE.md`. The finalized product name is **Markora**; Sol must use this one name consistently.
4. Send Sol the full **P00** prompt from `SOL_PROMPT_SEQUENCE.md`.
5. Let P00 read the architecture references and create `docs/SOL_CONTEXT.md` plus `docs/PROJECT_GAP_MATRIX.md`. P00 must not start coding the app.
6. Then send **P01**. P01 creates the actual React/Vite + Express/TypeScript monorepo in this same folder.
7. Continue P02 through P10 one at a time. After each phase, inspect the changed files and test evidence, then send the next prompt.

`reference/` contains the original source documents and must remain read-only. The app will be created beside it.

**Do not open only `reference/`. Do not create a second nested app folder. Do not paste P00–P10 together.**
