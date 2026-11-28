"""Host-side independent ATT2-HW and constrained canonical item checks."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
from pathlib import Path


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def signing_message(method: str, path: str, headers: dict, body: bytes) -> bytes:
    return "\n".join((
        "ATT2-HW", method, path, headers["X-HW-Device-Id"], headers["X-HW-Key-Id"],
        headers["X-HW-Timestamp"], headers["X-HW-Nonce"], sha256_hex(body),
    )).encode("utf-8")


def signature_text(key_bytes: bytes, message: bytes) -> str:
    digest = hmac.new(key_bytes, message, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def require(condition: bool, name: str) -> None:
    if not condition:
        raise ValueError(f"FAIL {name}")


def canonical_item(value: object) -> str:
    if value is None or type(value) is bool:
        return json.dumps(value)
    if type(value) is int and abs(value) <= 2**53 - 1:
        return str(value)
    if isinstance(value, str):
        value.encode("utf-8")  # Reject unpaired surrogates.
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return "[" + ",".join(canonical_item(item) for item in value) + "]"
    if isinstance(value, dict):
        keys = sorted(value, key=lambda key: key.encode("utf-16-be"))
        return "{" + ",".join(canonical_item(key) + ":" + canonical_item(value[key]) for key in keys) + "}"
    raise ValueError("Item must use the supported JSON domain.")


def main() -> None:
    fixture_path = Path(__file__).resolve().parents[2] / "shared/hardware-signing-vector.json"
    fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
    vector = fixture["hardware"]
    body = vector["body_utf8"].encode("utf-8")
    headers = vector["headers"]
    require(body.hex() == vector["body_hex"], "UTF-8 body bytes")
    require(sha256_hex(body) == vector["body_sha256"], "body SHA-256")

    path = "/api/v1/hardware/heartbeat"
    message = signing_message("POST", path, headers, body)
    require(message.hex() == vector["message_hex"], "signing message bytes")
    require(message.decode("utf-8") == vector["message_utf8"], "signing message text")
    # Public input pattern from the historical fixture, never a provisioned key.
    test_input = bytes(range(32))
    expected = headers["X-HW-Signature"]
    require(signature_text(test_input, message) == expected, "HMAC/base64url")
    require(signature_text(test_input, signing_message("POST", path, headers, body + b" ")) != expected,
            "tampered raw JSON")
    require(sha256_hex(b"") == fixture["empty_get_body_sha256"], "empty GET digest")
    require(signing_message("GET", "/api/v1/hardware/config", headers, b"").split(b"\n")[-1].decode("ascii")
            == fixture["empty_get_body_sha256"], "empty GET digest in the signing message")

    # Constrained RFC 8785 cross-check from tests/unit/p03-signing.test.ts.
    item = {"z": 1, "a": "ü\n", "b": 0}
    require(canonical_item(item) == '{"a":"ü\\n","b":0,"z":1}', "canonical JSON bytes")
    require(canonical_item(item) == canonical_item(dict(reversed(tuple(item.items())))), "item field order")
    print("PASS ATT2-HW UTF-8, SHA-256, exact message, HMAC/base64url, raw tamper, empty GET and canonical item cases.")


if __name__ == "__main__":
    main()
