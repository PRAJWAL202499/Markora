"""Refresh Markora's scoped contract, public fixtures and independent ZIPs."""
from __future__ import annotations

import argparse
import base64
import io
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

HANDOFF = Path(__file__).resolve().parent
ROOT = HANDOFF.parents[1]
METHODS = {"get", "post", "put", "patch", "delete"}
CHAPTERS = {
    "flutter": (
        "README.md", "API_REFERENCE.md", "AUTH_AND_DEVICE_SETUP.md",
        "QR_ATTENDANCE_FLOW.md", "SIGNING_AND_TEST_VECTORS.md", "ERROR_HANDLING.md",
        "IMPLEMENTATION_CHECKLIST.md", "examples/signing_bytes.dart",
        "examples/verify_golden.dart", "examples/synthetic-journey.json",
    ),
    "hardware": (
        "README.md", "API_REFERENCE.md", "TERMINAL_PROVISIONING.md",
        "FINGERPRINT_BINDINGS.md", "HMAC_AND_NONCE.md", "OFFLINE_AND_BATCH_SYNC.md",
        "IMPLEMENTATION_CHECKLIST.md", "examples/verify_golden.py",
        "examples/synthetic-journey.json",
    ),
}
SHARED_CHAPTERS = (
    "README.md", "ENVIRONMENTS_AND_SMOKE_TESTS.md", "HTTP_AND_RETRY.md",
    "COMPATIBILITY_AND_UPDATES.md",
)
HEALTH_PATHS = {"/health/live", "/health/ready"}
FLUTTER_AUTH_PATHS = {
    "/auth/activate", "/auth/password-reset", "/auth/login", "/auth/refresh", "/auth/logout",
}
FLUTTER_OPERATOR_OPS = {
    ("post", "/admin/employees"),
    ("post", "/admin/employees/{employeeId}/activation"),
    ("get", "/admin/employees/{employeeId}/devices"),
    ("post", "/admin/devices/{deviceId}/approve"),
    ("post", "/admin/devices/{deviceId}/reject"),
    ("post", "/admin/devices/{deviceId}/revoke"),
}
EXPECTED_COUNTS = {"flutter": 27, "hardware": 19}
PUBLIC_BYTE_FIELDS = ("body_utf8", "body_hex", "body_sha256", "message_utf8", "message_hex")


def is_in_scope(role: str, method: str, path: str) -> bool:
    if path in HEALTH_PATHS:
        return True
    if role == "flutter":
        return (
            path in FLUTTER_AUTH_PATHS or path == "/me" or path.startswith(("/me/", "/attendance/"))
            or (method, path) in FLUTTER_OPERATOR_OPS
        )
    return path.startswith(("/hardware/", "/admin/hardware/", "/super/hardware/")) or path in {
        "/admin/hardware", "/super/hardware",
    }


def references(value: object):
    if isinstance(value, dict):
        if "$ref" in value:
            yield value["$ref"]
        for child in value.values():
            yield from references(child)
    elif isinstance(value, list):
        for child in value:
            yield from references(child)


def scoped_contract(spec: dict, role: str) -> dict:
    paths = {}
    security_names = set()
    count = 0
    for path, node in spec["paths"].items():
        selected = {
            method: operation for method, operation in node.items()
            if method in METHODS and is_in_scope(role, method, path)
        }
        if selected:
            paths[path] = selected
        count += len(selected)
        for operation in selected.values():
            for choice in operation.get("security", []):
                security_names.update(choice)
    if count != EXPECTED_COUNTS[role]:
        raise ValueError(f"{role} scope changed to {count} operations. Review the API reference and scope.")

    component_prefix = "#/components/schemas/"
    schemas = spec["components"]["schemas"]
    selected_schemas = set()
    needed = list(references(paths))
    while needed:
        reference = needed.pop()
        if not reference.startswith(component_prefix):
            raise ValueError(f"Unsupported published reference {reference}")
        name = reference.removeprefix(component_prefix)
        if name not in selected_schemas:
            selected_schemas.add(name)
            needed.extend(references(schemas[name]))

    return {
        "openapi": spec["openapi"],
        "info": spec["info"],
        "servers": spec["servers"],
        "x-markora-handoff-scope": role,
        "paths": paths,
        "components": {
            "securitySchemes": {
                name: schema for name, schema in spec["components"]["securitySchemes"].items()
                if name in security_names
            },
            "schemas": {name: schema for name, schema in schemas.items() if name in selected_schemas},
        },
    }


def public_fixture(vectors: dict, role: str) -> dict:
    common = {
        "contract_version": vectors["contract_version"],
        "source": "docs/contracts/test-vectors.json in the Markora owner repository",
        "purpose": "Public, historical synthetic bytes for offline verification only.",
    }
    if role == "flutter":
        app = vectors["app"]
        for value in ("body", "message"):
            if app[value + "_utf8"].encode("utf-8").hex() != app[value + "_hex"]:
                raise ValueError(f"Inconsistent public APP fixture {value} bytes.")
        return {**common, "app": {
            field: app[field] for field in (
                "body_hex", "body_sha256", "message_hex", "public_key_pem", "signature_der_base64url",
            )
        }}
    hardware = vectors["hardware"]
    # The executable reconstructs the public counting pattern in memory. The
    # original key field and the QR server key stay out of both ZIPs.
    counting_pattern = base64.urlsafe_b64encode(bytes(range(32))).decode("ascii").rstrip("=")
    if hardware["secret_base64url"] != counting_pattern:
        raise ValueError("Review the new public hardware fixture input rule before packaging.")
    names = (
        "X-HW-Device-Id", "X-HW-Key-Id", "X-HW-Timestamp",
        "X-HW-Nonce", "X-HW-Signature",
    )
    return {
        **common,
        "hardware": {
            **{field: hardware[field] for field in PUBLIC_BYTE_FIELDS},
            "headers": {field: hardware["headers"][field] for field in names},
        },
        "empty_get_body_sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    }


def json_bytes(value: dict) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def archive_bytes(files: dict[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with ZipFile(buffer, "w", compression=ZIP_DEFLATED) as archive:
        for name, content in sorted(files.items()):
            member = ZipInfo(name)
            member.external_attr = 0o100644 << 16
            archive.writestr(member, content, compress_type=ZIP_DEFLATED)
    return buffer.getvalue()


def build(check: bool) -> None:
    spec = json.loads((ROOT / "packages/contracts/openapi.json").read_text(encoding="utf-8"))
    vectors = json.loads((ROOT / "docs/contracts/test-vectors.json").read_text(encoding="utf-8"))
    version = spec["info"]["version"]
    if vectors["contract_version"] != version:
        raise ValueError("The published spec and test-vector revision must match.")

    for role, chapters in CHAPTERS.items():
        documents = {
            **{f"{role}/{name}": (HANDOFF / role / name).read_bytes() for name in chapters},
            **{f"shared/{name}": (HANDOFF / "shared" / name).read_bytes() for name in SHARED_CHAPTERS},
        }
        generated = {
            f"shared/openapi-{role}.json": json_bytes(scoped_contract(spec, role)),
            f"shared/{role}-signing-vector.json": json_bytes(public_fixture(vectors, role)),
        }
        files = {**documents, **generated}
        outputs = {
            **generated,
            f"markora-{role}-handoff-{version}.zip": archive_bytes(files),
        }
        for path, content in outputs.items():
            target = HANDOFF / path
            if check:
                if not target.is_file() or target.read_bytes() != content:
                    raise ValueError(f"Missing or stale handoff artifact: {path}")
            else:
                target.write_bytes(content)
        print(f"{role}: {EXPECTED_COUNTS[role]} OpenAPI operations, {len(files)} ZIP entries, contract {version}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare generated artifacts without writing them")
    build(parser.parse_args().check)
