# SDCP source configuration and authorization contract

Goal 1, Stage 7 defines the pure policy boundary for exactly one read-only SDCP
printer source. The first alpha now persists and activates that opaque state
through separate storage and runtime modules. The policy functions themselves
remain deterministic and perform no filesystem, clock, UI, or socket behavior.

## Versioned single-source schema

The protocol-neutral source-authorization lifecycle holds at most one
`SdcpSourceConfigurationV1`. The version 1 structure contains only:

| Field | Required value or policy |
| --- | --- |
| `schemaVersion` | `1` |
| `revision` | Positive safe integer, increased for every accepted edit |
| `localPrinterId` | Stable Goo Buddy-local ASCII identifier |
| `displayLabel` | Trimmed, NFC-normalized owner label without control characters |
| `driverId` | Exactly `elegoo.sdcp-v3` |
| `endpoint.scheme` | Exactly `ws` |
| `endpoint.ipv4Address` | Canonical private RFC1918 unicast IPv4 |
| `endpoint.port` | Exactly `3030` |
| `endpoint.path` | Exactly `/websocket` |
| `readOnly` | Exactly `true` |

The schema is singular and has no printer array. It has no arbitrary URL,
hostname, DNS name, username, password, credential, access code, `MainboardID`,
MAC address, discovery payload, model, capability grant, command, or G-code
field. Unknown and forbidden fields fail validation. Model names and advertised
capabilities never authorize a source.

The canonical endpoint is derived internally from the validated components as
`ws://<private-ipv4>:3030/websocket`. No public function returns that endpoint.

## Address policy

Only canonical dotted-decimal addresses in these ranges are accepted:

- `10.0.0.0/8`;
- `172.16.0.0/12`; and
- `192.168.0.0/16`.

Leading zeroes, abbreviated IPv4, hostnames, IPv6, and IPv4-mapped IPv6 are
rejected. Unspecified, loopback, link-local, multicast, limited broadcast,
documentation, shared, benchmarking, reserved, and public addresses are
rejected with typed reasons. Link-local `169.254.0.0/16` is deliberately
excluded because it is not an owner-approved RFC1918 endpoint.

Without a subnet mask, the contract cannot prove every directed-broadcast
boundary. It therefore fails conservatively by excluding RFC1918 addresses with
a final octet of `0` or `255`. A later network-configuration goal may refine
that policy only with an explicitly reviewed subnet contract.

## Authorization digest

Authorization uses SHA-256 and the lowercase form `sha256:<64 hex characters>`.
The digest input is the UTF-8 encoding of this compact JSON tuple with no
whitespace:

```text
[
  "goo-buddy.sdcp-source.authorization",
  digestVersion,
  schemaVersion,
  revision,
  localPrinterId,
  displayLabel,
  driverId,
  canonicalEndpoint,
  readOnly
]
```

The fixed order and normalized field rules make serialization deterministic.
The digest binds the configuration revision and every material field, including
the exact local identity and endpoint. An accepted edit must increase the
revision and clears pending or approved authorization.

SHA-256 is an integrity binding, not owner authentication or a secret. Owner
identity, authentication, key custody, credential custody, and durable storage
remain future gates.

## Confirmation

Every configuration begins unapproved. A pending confirmation uses a
caller-supplied confirmation identifier, request timestamp, and expiry timestamp.
The module supplies no clock or randomness. Confirmation identifiers are
validated, single-use, and retained internally to reject replay. The maximum
confirmation window is ten minutes; confirmation at the expiry boundary is
expired.

Exact confirmation requires the same local printer ID, configuration revision,
confirmation identifier, digest, and an in-window caller timestamp. Cross-printer
confirmation, stale revision, changed digest, nonce mismatch, replay, confirmation
before the request, and expiry all fail closed with typed reasons. Confirmation
authorizes only this versioned read-only SDCP configuration; it grants no
discovery, camera, file-transfer, Moonraker, capability, command, or second
endpoint authority.

## Lifecycle

| From | Accepted transition | To |
| --- | --- | --- |
| `absent` | Valid initial draft | `draft` |
| `absent` | Invalid initial draft | `invalid` |
| `draft` | Create bounded owner preview | `pending_confirmation` |
| `draft`, `pending_confirmation`, `authorized`, `enabled`, `disabled` | Valid higher-revision edit | `draft` |
| any editable phase | Invalid edit | `invalid` |
| `pending_confirmation` | Exact confirmation | `authorized` |
| `authorized`, `disabled` | Enable | `enabled` |
| `enabled` | Disable | `disabled` |
| `pending_confirmation`, `authorized`, `enabled`, `disabled` | Revoke | `revoked` |
| any non-absent, non-quarantined phase | Policy or integrity quarantine | `quarantined` |
| `invalid`, `revoked`, `quarantined` | Valid explicit recovery draft | `draft` |
| any non-absent phase | Delete | `absent` |

Recovery from a state that retains configuration requires a higher revision.
An invalid edit retains the last accepted revision internally while clearing
approval, so recovery cannot roll the revision backward.
Recovery returns only to `draft`, so a new preview and exact confirmation are
mandatory before authorization or enablement. Revoked and quarantined states
cannot be enabled directly. Illegal transitions preserve the prior immutable
state and return a typed rejection.

## Views and redaction

Authorization objects are opaque and immutable. Dashboard-safe views contain
only lifecycle, approval status, local ID, display label, driver, revision, and
read-only status. They contain no endpoint component, digest, confirmation
identifier, timestamp, or internal approval record.

The separate owner-confirmation preview contains the versioned digest and
caller-supplied confirmation metadata, but shows only a network hint such as
`192.168.*.*`. It never exposes the canonical endpoint. Consumers must keep this
owner-only preview behind the future authenticated owner flow; it is not an
unauthenticated dashboard projection.

## Boot eligibility

Boot eligibility is a pure decision and never starts a connection. It is true
only when:

1. lifecycle is `enabled`;
2. the internal approval digest still matches the exact configuration; and
3. caller-supplied versioned durable evidence matches the local ID, revision,
   and authorization digest exactly.

An enabled state without durable evidence is ineligible. `absent`, `draft`,
`pending_confirmation`, `authorized`, `disabled`, `revoked`, `invalid`, and
`quarantined` are always ineligible. This defines a future restart gate; Stage 7
does not make any state durable.

## Alpha integration boundary

The alpha's separate store serializes and restores this state, and the separate
runtime may issue an opaque transport activation only when exact durable boot
evidence passes this contract. The authorization module itself still adds no
filesystem, environment, logging, HTTP, timer, implicit clock, randomness,
discovery, command, mutation, LAN listener, deployment, or physical-printer
behavior. Owner authentication, authenticated LAN UI, discovery, and physical
validation remain separately reviewed gates.
