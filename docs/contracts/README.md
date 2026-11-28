# Markora — active contract source

P08 contract **0.8.0** documents **83 paths / 89 operations**, preserving P01–P07 behavior and migration head **0007_private_archives**. The published wire authority is `packages/contracts/openapi.json`. [api.md](api.md), [Flutter app.md](app.md) and [hardware.md](hardware.md) consolidate current integration semantics; phase notes retain implementation history and are subordinate to these current documents.

Edit the shared Zod schema definitions in packages/contracts/src/, then run `npm run contracts:generate`. OpenAPI request schemas describe input defaults; named request/response components are reusable. The generator derives routes.md and generated-wire.ts from OpenAPI. `npm run contracts:check` fails on drift. Express uses the same runtime validators; generated WireSchemas/WireOperations supplement existing inferred domain types without a parallel client or configuration system.

P08 compares registered Express routes and tests anonymous access to all protected routes, with preserved role/outlet/CSRF/Origin and response/transaction suites. Active [test-vectors.json](test-vectors.json) preserves unchanged synthetic signing bytes; `node scripts/verify-signing.mjs` validates independently using OpenSSL. Real phone/ESP32/R307 and hosted interoperability remain UNVERIFIED.

Original reference/ OpenAPI/routes/fixtures are immutable historical inputs, including Version 1.0 background. All twelve original hashes must remain unchanged. Current successor architecture is [p08-contracts.md](../architecture/p08-contracts.md).
