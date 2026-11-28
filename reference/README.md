# Attendance architecture and implementation handoff

Version 2.0 | 16 November 2026

This package reviews the supplied Version 1.0 architecture and provides the revised design, work phases and one API contract for the backend, employee app, hardware and website. It does not contain a running attendance product. Start implementation with the prompt and complete the phase gates before rollout.

| File | Give to | Purpose |
| --- | --- | --- |
| architectur.md | Everyone | Design, original flaws, replacements, data model, security, cost and failure behavior |
| phases.md | Team lead / implementer | Ordered work packages and meaningful acceptance gates |
| AGENTS.md | GPT-6.1 Sol / coding workspace | Repository rules and correctness invariants |
| implementation-prompt.md | GPT-6.1 Sol | Copyable complete implementation instruction |
| output/pdf/implementation-prompt-sol-6.1.pdf | User / GPT-6.1 Sol | Shareable PDF containing the same prompt |
| openapi.json | All implementers | OpenAPI 3.1 method/path/request/response contract |
| api.md | All implementers | Authentication, signatures, retries, offline review and examples |
| routes.md | Friends building clients | Every fetch/post/put/patch/delete destination grouped by client |
| hardware.md | Hardware friend | ESP32/sensor enrollment, intent controls, queue, HMAC and acknowledgment rules |
| app.md | App/web friend | Mobile key/capture/retry UX, admin UI and display behavior |
| test-vectors.json | App, firmware and backend friends | Synthetic byte-level ECDSA/HMAC interoperability fixtures; unsafe test keys only |
| reference/original-architecture.txt | Team lead | Unmodified supplied Version 1.0 text |
| tools/build_handoff.py | Document maintainer | Rebuild contract, route index, synthetic vectors and PDF |
| tools/check_handoff.mjs | Document maintainer | Independent Node signature and contract-reference checks |

The biggest changes are deliberate hardware IN/OUT, versioned transactions, review of delayed terminal captures, sensor-specific binding revisions, and removal of automatic midnight OUT and unverified face recognition. Cross-outlet admins see aggregates; personal details remain own-outlet scoped. Price, hardware capacity and legal processing choices require current verification before production.

All client requests go to API_BASE_URL. `https://attendance.example.com/api/v1` is a reserved example, not a server. The hardware terminal and phone never connect directly to PostgreSQL/Supabase. Hardware acknowledgment is item-specific; only ACCEPTED changes live attendance, while queued and REQUIRES_REVIEW remain visibly pending.

Copy this whole folder into the implementation workspace, attach the PDF or paste implementation-prompt.md into GPT-6.1 Sol, and let it start Phase 0. Send hardware.md + api.md + routes.md + openapi.json + test-vectors.json to the hardware friend; send app.md and the same contract files to the app/web friend. Share architectur.md and phases.md with both.

Document checks validate contract references/path/security coherence, cross-language synthetic signatures and the rendered PDF. They do not demonstrate actual endpoint execution, app behavior, PostgreSQL transactions, hardware durability or production readiness; those are implementation phase gates.
