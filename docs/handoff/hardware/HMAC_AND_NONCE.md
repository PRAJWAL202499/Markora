# ATT2-HW authentication and golden vector

Every terminal endpoint uses HTTPS and five signed headers. Use canonical formats so the bytes you sign agree with the bytes the server verifies.

| Header | Value |
| --- | --- |
| **X-HW-Device-Id** | Lowercase enrolled terminal UUID. |
| **X-HW-Key-Id** | Provisioned key ID matching **[a-z0-9_-]{1,64}**. |
| **X-HW-Timestamp** | Canonical nonnegative decimal Unix **upload seconds**. Use **0** or a nonzero leading digit, up to 13 digits. The backend accepts a clock difference of at most **120 seconds**, inclusive. |
| **X-HW-Nonce** | Fresh random **16 bytes** encoded as exactly **32 lowercase hex** characters for each transport attempt. The server reserves it per terminal after checking HMAC for **300 seconds**. |
| **X-HW-Signature** | Unpadded canonical base64url of all **32 raw HMAC-SHA256 bytes**. It is 43 characters. |

Use the exact uppercase method and case-sensitive path including **/api/v1**. Reject redirects for signed requests. No query, trailing slash or alternate encoding is part of a valid hardware path. Signed GETs have an **empty body**, including status and config. POSTs hold the exact raw UTF-8 bytes with **Content-Type: application/json** and no compression. The upload clock and transport nonce are independent of the original capture time and challenge.

~~~text
ATT2-HW
<uppercase HTTP method>
<exact path including /api/v1>
<device UUID>
<key ID>
<decimal upload Unix seconds>
<lowercase hex transport nonce>
<lowercase hex SHA-256 of raw body bytes>
~~~

Join the eight lines with bytes 0x0A without a trailing LF. For a GET, SHA-256 is computed over zero bytes. HMAC uses the **raw decoded 32-byte terminal key** then the UTF-8 signing message. Base64url-encode the binary MAC, not a string of its hex representation.

## Platform-neutral pseudocode

~~~text
bodyBytes = empty byte array for GET, otherwise freeze the outgoing UTF-8 bytes
digestText = lowercaseHex(SHA256(bodyBytes))
uploadSeconds = canonicalDecimal(trustedUtcSecondsAtSend)
nonceText = lowercaseHex(cryptographicallyRandomBytes(16))
messageBytes = utf8(joinWithLF([
  "ATT2-HW", method, exactPath, terminalId, keyId, uploadSeconds,
  nonceText, digestText
]))
signature = base64urlWithoutPadding(HMAC_SHA256(provisionedRawKeyBytes, messageBytes))
send exactly exactPath, headers and bodyBytes
~~~

A client can resubmit the same immutable event with a new signed transport request. It must compute a fresh timestamp, nonce and signature even if a prior attempt timed out. A known nonce rejection is **401 HW_NONCE_REPLAY**. Signed path, timing, key, and byte verification are request-wide. They are checked before any per-item ingestion acknowledgement.

## Event identity is a separate check

The backend validates the complete batch before processing items. It derives each item's canonical representation in a constrained RFC 8785 JSON domain, then uses that representation and its hash to compare observations.

- Sort object names by UTF-16 code units. Recursively render JSON with compact delimiters, preserved array order, well-formed Unicode, and ECMAScript safe-integer/string escaping. The accepted event schemas use nonnegative safe integers and strict field sets. Duplicate message keys fail before ingestion.
- Preserve each event's actual values and types, including exact timestamp strings. Adjusting batch-level whitespace or reordering a retry can still yield the same canonical **item**. Every changed body needs a new raw-body transport signature.
- The wire signature always covers the hash of actual transmitted bytes. A canonical item hash is a server deduplication check. There is no additional item-hash header.

## Offline verification

From the extracted package root with Python 3.10 or later:

~~~powershell
python hardware/examples/verify_golden.py
~~~

The included host verifier implements the pseudocode with Python standard libraries. It checks original upload body and message UTF-8, SHA-256, the exact published HMAC signature, rejection of an altered raw body, the empty GET digest, and a constrained canonical item case. The fixture is public and historical. Its input pattern is reconstructed in memory solely for the host byte test. Keep provisioned credentials separate. Prove your ESP32 output independently against the fixture, then exercise authorized HTTPS with a real provisioned terminal.

[Machine-readable public vector](../shared/hardware-signing-vector.json) · [Executable verifier](examples/verify_golden.py)
