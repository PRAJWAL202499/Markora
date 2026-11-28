# Flutter error handling and recovery

A retryable HTTP failure and a stale employee decision need different responses. Always display the last confirmed status separately from a pending or unknown outcome. Save a safe **X-Request-Id** and structured code for diagnosis. One failed QR, expired challenge or absent network connection never counts as a punch.

| Code and HTTP | Meaning | Client response |
| --- | --- | --- |
| **AUTH_FAILED** 401 | Login checks failed for credentials, account/outlet availability, channel, lockout or supplied device. | Keep the response generic. Ask the user to check details or the owner to check account and device status. |
| **AUTH_REQUIRED** 401 | A protected access token or a refresh session is unavailable. | Rotate an applicable valid refresh credential once through the shared serial refresh path. Require login if expired, revoked, reused or uncertain. Avoid refreshing repeatedly. |
| **ACTIVATION_INVALID** 401 | A token is invalid, used, expired, revoked or unsuitable for password setup. | Request a new link privately. |
| **DEVICE_NOT_APPROVED**, **ACCOUNT_DISABLED**, **OUTLET_FORBIDDEN**, **PERMISSION_DENIED** 403 | Live authority failed. **OUTLET_FORBIDDEN** can also mean a different outlet QR. | Re-read profile/state if allowed. Guide the user to approved device, active assignment and correct display. Ask admin when access or membership changed. |
| **QR_INVALID**, **QR_FUTURE** 400, **QR_SIGNATURE_INVALID** 401, **QR_EXPIRED** 410 | Invalid, future, unverifiable or expired display QR. | Ask for a fresh scan at the correct outlet. For persistent failures verify kiosk fresh state, QR generation and operator time. A QR rejection is not an auth refresh signal. |
| **CHALLENGE_FORBIDDEN** 403 | Challenge, nonce and action/device/outlet/version do not match. | Discard that mismatched attempt, re-read state and request a fresh challenge for the explicit action. |
| **CHALLENGE_USED** 409, **CHALLENGE_EXPIRED** 410 | A new send cannot use an already-consumed or expired challenge. | If the previous response is uncertain, recover the original exact request first. After a known terminal result, obtain fresh proof for a new deliberate action. |
| **STATE_CONFLICT** 409 | The locked version or intent disagreed with current state. Current state/version can be in error.details. | Fetch GET /me/state and let the user decide. Request a new challenge/key for a deliberately confirmed new action. |
| **IDEMPOTENCY_CONFLICT** 409 | Your key was reused with different bytes. | Restore the original stored request if its outcome is unknown. Inspect state/history or contact support if exact intent cannot be recovered. |
| **SIGNATURE_FORMAT_INVALID** 400, **SIGNATURE_INVALID** 401 | Invalid signature text/DER or signature that cannot verify under the registered key. | Compare transport bytes to golden test input and verify key custody. Do not fall back to an unsigned request. |
| **INVALID_CURSOR** 400 | A context-bound cursor no longer works, for example after a correction. | Reload the month at its first page. |
| **DEVICE_KEY_CONFLICT**, **DEVICE_PENDING**, **DEVICE_REPLACEMENT_CONFLICT** 409 | Device ID/key, pending request or replacement state conflicts. | Read current owned devices and use the existing registration or resolve approval. |
| **RATE_LIMITED** 429 | Attempt limit. | Honor Retry-After:60 and reduce polling. |
| **DEPENDENCY_UNAVAILABLE** 503, **INTERNAL_ERROR** 500, transport failure | The operation may need retry or result recovery. | Use the route-specific recovery rules just below. |

[Common HTTP errors](../shared/HTTP_AND_RETRY.md) · [Operation-specific error mapping](API_REFERENCE.md)

## If connectivity drops

**Before sending a punch.** A phone cannot create accepted offline attendance. It needs the live API, an approved session/device, a suitable QR and a bound challenge. If the old proof has expired and nothing was sent, ask the employee to confirm again using fresh state and proof.

**After a possible send.** Reauthenticate the same device if needed. Replay **the same serialized bytes, request key and valid signature** under current same-device authorization. The saved JSON response and code can replay after QR/challenge expiry, as long as current identity/signature checks pass and the receipt is available. The contract preserves 90-day APP receipt protection. Use current state/history to see where the employee is now. The returned acceptance may be an older recorded transition.

**After a known failure.** Any new attempt uses a fresh deliberate intent, fresh proof and a new key. A correctly bound client failure may have consumed its challenge and stored its exact error as a receipt. Structural/signature failure and unrelated challenge binding do not create an attendance receipt. Never edit the body of a potentially committed request. Never replace an expired QR within bytes tied to an existing key. Hardware offline ingestion is a different API and does not give the phone an offline punch capability.

**After lost refresh.** Native refresh rotates one credential at a time. If outcome is uncertain and there is no saved successor, sign in again. Do not recover a refresh by replaying a used token. Recover any separate pending punch after regaining valid same-device access.
