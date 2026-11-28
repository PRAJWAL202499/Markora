# Compatibility and interface updates

This handoff targets **0.8.0**. API base version **/api/v1** is a route prefix. The contract revision identifies the published schemas and signing semantics. Keep both in release notes and acceptance evidence. OpenAPI validates field shape and basic constraints. Express checks membership, device/terminal status, exact bytes, state, binding validity, replay, and PostgreSQL transactions.

## Assumptions to keep out of client code

- Treat only accepted server results as attendance. A scan, sensor match, local state, HTTP connection or pending upload alone cannot establish presence.
- State, access, keys and bindings can change while a client is offline. Refresh or read the relevant server resource. Present conflicts to a person rather than changing intent.
- Phone login, browser administration, display pairing and terminal requests use different credentials. Keep all database and server-held signing keys outside clients.
- The active and previous QR interval may be eligible on the server subject to its key and outlet checks. The display changes at each boundary. QR relay and a phone's local clock are not reliable independent presence proofs.
- Review acceptance is human-controlled, and older live history can lose detail under retention. Avoid promising client-side auto-acceptance after reconnect or a personal archive feed.
- Hardware queue durability, certificates, physical enrollment, power-loss recovery and Android Keystore are supplied by the actual client teams. The server code and tests cannot establish those properties in a device.
- Hosted availability, deployment, provider limits, job execution, and production approval need separate evidence. The handoff contains no configured hosted origin.

## Interface change procedure for the owner and both teams

1. Write down the affected installed clients, current and proposed behavior, auth, replay/state rules, error codes and any data migration. Agree on overlap and rollout before changing existing required fields, enums, time bounds, algorithms or signing bytes.
2. In the owner repository, change the Zod validator and owning operation registry under **packages/contracts/src/** alongside the Express handler, authorization and tests. Owners of external clients should review any semantically relevant change, including strict response objects and conditional inputs.
3. Select and record the agreed contract revision. Update **CONTRACT_VERSION** in **packages/contracts/src/index.ts**, the published test-vector revision, and the active APP and terminal handoffs. Preserve old vector bytes for supported clients. An incompatible format needs a coordinated new operation/version or rollout plan. A change to the revision string alone cannot make a client compatible.
4. Run **npm run contracts:generate**, **npm run contracts:check**, contract parity tests and **npm run signing:verify**. Run the focused disposable PostgreSQL tests for changed behavior. Compare the installed clients against the new documented schemas.
5. Review the handoff API references, allowlisted route scopes, fixtures, examples, verification notes and version labels. From the owner repository root run **python docs/handoff/build_packages.py** and **python docs/handoff/build_packages.py --check**. Run each role's included verifier from the extracted ZIP. Retire earlier packages according to the rollout agreement.
6. Record host-side byte checks and deployed, authenticated physical smoke results independently. Release only when the agreed account/outlet scopes, retry behavior, queue/key custody and error recovery meet the applicable checklist.
