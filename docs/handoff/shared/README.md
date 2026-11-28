# Shared Markora integration materials

Use **Markora API 0.8.0**, published as OpenAPI **3.1.0** with service base path **/api/v1**. Start in the role folder of your download. Its API reference links to the included scoped OpenAPI JSON and describes server rules that a schema alone cannot express. The shared folder includes only the relevant role's public signing fixture and OpenAPI copy in each ZIP.

| Read | Use it for |
| --- | --- |
| [Environments and smoke tests](ENVIRONMENTS_AND_SMOKE_TESTS.md) | Find the local base, staging status, health checks and owner-assisted integration sequence. |
| [HTTP and retry behavior](HTTP_AND_RETRY.md) | Decode envelopes, request references, status codes, and transport uncertainty. |
| [Compatibility and interface updates](COMPATIBILITY_AND_UPDATES.md) | Coordinate API versions and learn which behaviors need server or physical acceptance. |

The Flutter ZIP carries **openapi-flutter.json** and **flutter-signing-vector.json**. The hardware ZIP carries **openapi-hardware.json** and **hardware-signing-vector.json**. These are derived from the owner repository's authoritative **packages/contracts/openapi.json** and **docs/contracts/test-vectors.json**. The scoped JSON includes the original selected operation objects and all their schema references. The public fixture copies preserve the relevant original signing bytes and signatures with key material excluded, apart from the Flutter vector's **public verification key**.

Tools used for the handoff are offline and operate on public deterministic input. A passing vector checks bytes and algorithms. Device-owned keys, physical sensors, secure storage, time and networking each require their own acceptance evidence.
