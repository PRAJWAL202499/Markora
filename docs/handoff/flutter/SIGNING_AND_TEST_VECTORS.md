# ATT2-APP signing bytes and golden vector

## What the signer sees

Freeze the body as **UTF-8 JSON bytes** and compute lowercase hex SHA-256 over that exact byte array. Construct this UTF-8 message with LF (0x0A) between lines and no trailing LF:

~~~text
ATT2-APP
POST
/api/v1/attendance/punches
<device_id from JSON>
<challenge_id from JSON>
<nonce from JSON>
<idempotency_key from JSON>
<lowercase hex SHA-256 of the unmodified UTF-8 body>
~~~

Use P-256 ECDSA with SHA-256 over the **whole message**. For Android **SHA256withECDSA**, update the signer with the message bytes and call sign. It applies the message hash itself. If you use a lower-level prehashed signer, take the message SHA-256 once. The final signature encoding is **ASN.1 DER SEQUENCE of two positive minimally encoded INTEGERs (r and s)**. If the platform gives raw 64-byte P1363 r||s, convert through a verified DER encoder. Base64url-encode the DER bytes without padding, whitespace or line breaks. Send it as **X-Device-Signature**. Send the same raw JSON with **X-Device-Id** matching the body, **Authorization: Bearer**, and **Content-Type: application/json**.

Canonical here means the signing message above. The JSON itself uses the raw bytes that went on the wire. Key order, spaces, line endings and UTF-8 escaping become material for that particular request. Keep those bytes after signing and use a byte-oriented HTTP body. A Dio or HTTP interceptor must leave the raw body and path untouched. The signature header is separate from JSON. Signing does not send the private key, and the key alias and signing bridge should remain scoped to the app and intended account.

[Reusable Dart byte construction and header encoding](examples/signing_bytes.dart)

## Verify without a backend

From the extracted package root with Dart and OpenSSL on PATH:

~~~powershell
dart flutter/examples/verify_golden.dart
~~~

Set **OPENSSL_BIN** only if the executable needs a local path override. The script uses OpenSSL for SHA-256 and P-256 verification, and Dart for wire-byte construction, JSON field extraction and the base64url/DER round trip. It decodes the published synthetic UTF-8 body from hex, checks SHA-256 and reconstructed message bytes against the preserved fixture, verifies the signature with the public key, and requires verification to fail after an extra LF. The fixture's body and message are stored as hex so the precise expired test bytes survive export. This is an offline test using public verification data.

For on-device acceptance, sign the same example **message** with a fresh disposable Android Keystore key and verify with that key's exported public PEM. Fresh ECDSA signatures can differ even for the same message. Compare the input bytes, format and valid verification result. Then register that test phone's public key, gain approval, and prove the HTTPS server accepts a fresh real test punch after scanning a live QR. Build/runtime key custody, DER output and HTTP body handling are physical-client gates.

[Runnable Dart verifier](examples/verify_golden.dart) · [Public APP fixture](../shared/flutter-signing-vector.json) · [Acceptance checklist](IMPLEMENTATION_CHECKLIST.md)
