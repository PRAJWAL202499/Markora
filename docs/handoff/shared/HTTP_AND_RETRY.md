# Common HTTP behavior and retries

## Wire format

Paths use **/api/v1**. Write JSON as uncompressed UTF-8 with **Content-Type: application/json**. The general body ceiling is **64 KiB**. POST /hardware/events allows **256 KiB** and at most 50 items. GET calls in the package have empty bodies. Unknown fields and unexpected query parameters can fail validation. Use lowercase UUIDs, UTC ISO timestamps ending **Z**, and safe integer values within **0–9,007,199,254,740,991** wherever the schema calls for nonnegative integers.

A successful JSON response has **data** and **request_id**. A 204 success has an empty body. On a structured failure, read **error.code**, **error.message**, **error.retryable**, **error.details** and the top-level **request_id**. **X-Request-Id** is the current transport attempt's reference. A replayed APP punch has its original JSON request_id. Store only safe references and status/code with device logs. Handle a missing or non-JSON body as a transport or upstream failure. The backend will not necessarily have produced a receipt.

| HTTP | Normal interpretation | Client action |
| --- | --- | --- |
| 200, 201, 204 | Check the endpoint's documented result. A hardware batch can return 200 with unacknowledged items. | Parse the matching success type and inspect each item status where applicable. |
| 400 / 413 / 415 | Validation/encoding error, payload too large, or unsupported media. | Fix shape, headers/encoding or cap. For oversized terminal batches, split while preserving events. |
| 401 | Missing/expired access, invalid activation, or signature, upload clock or nonce failure. | Branch on the **code**. Only refresh an APP bearer for an applicable session-authentication problem. |
| 403 / 404 | Authority unavailable, resource absent/hidden, or wrong route. A 403 can also indicate a mismatched APP challenge. | Re-read the relevant account, binding or route in the role's guide. Avoid inferring data about other users/devices. |
| 409 | State/idempotency/device/terminal conflict. | Follow the operation's conflict handling. Never silently choose new employee intent or rewrite captured facts. |
| 410 | Expired QR or challenge in applicable routes. | For an acknowledged APP error, obtain fresh input for a deliberate new action. Terminal item expiry can appear as an item code in a 200 batch. |
| 429 | Throttle, typically **RATE_LIMITED** and **Retry-After: 60**. | Respect Retry-After and back off. Stop cascading polls. |
| 500 / 503 or timeout | Server/dependency problem or uncertain transport outcome. | Recover using the route-specific idempotency rules. Preserve pending work. |

Common server codes include **VALIDATION_ERROR**, **PAYLOAD_TOO_LARGE**, **UNSUPPORTED_MEDIA_TYPE**, **RESOURCE_NOT_FOUND**, **DATA_CONFLICT**, **RATE_LIMITED**, **INTERNAL_ERROR**, and **DEPENDENCY_UNAVAILABLE**. The readiness route reports **DEPENDENCY_UNAVAILABLE** for its database failure. Use the role references for domain-specific codes.

## Transport uncertainty differs by operation

| Operation | What to preserve | Recovery |
| --- | --- | --- |
| NATIVE refresh | One current refresh token in OS secure storage, with one in-flight rotation. | Atomically replace with the returned successor. If the outcome is uncertain and the successor is missing, sign in again. Reusing an already-consumed token revokes its family. |
| APP signed punch | Original body **bytes**, idempotency key, device ID and signature. | Send that exact punch under current valid authorization to recover its original receipt. A deliberately new attempt gets fresh proof and its own key. |
| Hardware request | The immutable event IDs, sequences and item facts, plus the durable local queue. | Use a **new transport timestamp/nonce/signature** for every retry. Rebuild a batch from the same immutable items and apply each validated acknowledgment individually. |

Retry only when the reason and operation make it appropriate. Use backoff with jitter for temporary failures, and surface persistent or nonretryable problems for action. Never suppress a 401/403 by weakening TLS or switching to a more privileged credential.
