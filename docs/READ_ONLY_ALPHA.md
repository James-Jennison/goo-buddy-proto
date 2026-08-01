# Read-only Centauri Carbon alpha contract

Goal 1's first usable alpha joins the previously reviewed normalization,
assembly, dashboard-adapter, WebSocket, and authorization boundaries into one
local vertical slice. It remains an alpha: physical-printer validation,
authenticated LAN access, discovery, controls, release packaging, and
deployment are separate gates.

## Default and trust boundaries

- The HTTP listener defaults to `127.0.0.1:3080`. The setup API accepts state
  changes only from an exact loopback `Origin` and `Host`, with a process-local
  CSRF token and JSON content type. The request body is limited to 8 KiB.
- The browser supplies only an owner label and canonical RFC1918 IPv4 address.
  Scheme `ws`, port `3030`, path `/websocket`, driver `elegoo.sdcp-v3`, local
  printer ID `centauri-carbon-1`, and read-only mode are fixed by the server.
- The exact endpoint appears only in the loopback owner-confirmation surface
  while confirmation is pending. Dashboard, health, transport views, ordinary
  status responses, rejection messages, and logs do not expose it.
- Simulator mode is the default. Saving, previewing, confirming, or enabling a
  source does not connect. The owner must explicitly select **Authorized
  printer** after the exact enabled authorization is durable.
- A saved live selection may reconnect after restart only when the enabled
  lifecycle, approval digest, and separately stored durable evidence still
  match exactly. Otherwise startup switches to simulator and opens no socket.

The loopback setup surface relies on the local operating-system/browser user as
the owner boundary. It is not authenticated LAN administration. Binding the UI
to a LAN interface remains prohibited until pairing, secure cookies, CSRF, and
rate-limit contracts are implemented together.

## Atomic configuration store

The data directory is configurable with `GOO_BUDDY_DATA_DIR`; native development
defaults to `./data`, while the container uses `/var/lib/goo-buddy` on a writable
named volume. The native default is ignored by Git so local endpoint and approval
material cannot be added accidentally.

The store uses a versioned envelope and a SHA-256 integrity checksum over its
canonical payload. Authorization remains governed by the Stage 7 digest and
lifecycle. SHA-256 is integrity binding, not authentication.

Writes use this bounded sequence:

1. require a real directory and enforce mode `0700`;
2. create one `0600` temporary file without following a symlink;
3. write the complete envelope and `fsync` the file;
4. rotate the prior primary to a backup and `fsync` the directory;
5. atomically rename the temporary file to the primary; and
6. enforce mode `0600` and `fsync` the directory again.

On load, unknown envelopes, invalid checksums, invalid authorization state,
oversized files, symlinks, and permissive file modes fail closed. A valid prior
backup is restored, but a recovered live selection is forced back to simulator
until the owner explicitly starts it again. Otherwise corrupt candidates are
renamed to deterministic `.corrupt` quarantine files and the runtime stays in
simulator mode. Reset
creates a clean absent/simulator envelope without deleting quarantined evidence.
The only v0 migration is an explicitly empty simulator envelope; an unsigned
configured source is never migrated into authority.

Configuration operations are serialized. Every setup response waits for its
atomic write. Shutdown first stops the active transport and then waits for all
store work to finish.

## Authorized activation and live projection

The production transport factory accepts no URL. It accepts only an opaque
activation issued after Stage 7 boot eligibility succeeds against exact durable
evidence. The synthetic test factory remains separately named and accepts only
literal `127.0.0.1` endpoints. Tests may inject a connector that observes the
authorized RFC1918 target while redirecting the actual socket to an ephemeral
loopback fixture; production does not inject that seam.

Editing, disabling, revoking, corruption, evidence mismatch, or selecting the
simulator stops the socket and suppresses its reconnect work. Reconnect uses the
existing capped policy and starts a new assembler session. Live status and
attributes still flow through the Stage 1 normalizer, Stage 2 assembler, Stage 3
adapter, `GET /api/v1/printers`, and the protocol-neutral browser renderer.
Current, retained, stale, disconnected, waiting, and invalid data retain their
existing meanings.

No application payload is sent. This alpha does not send SDCP Cmd 0, Cmd 1,
heartbeats, subscriptions, acknowledgements, refreshes, G-code, or mutation
commands. Only WebSocket upgrade/framing, close control frames, and automatic
protocol pong behavior supplied by `ws` remain.

## Setup API

`GET /api/v1/setup` returns the CSRF token and local owner setup view. Fixed
state-changing routes cover draft save, confirmation preview, exact
confirmation, enable, disable, revoke, simulator/live mode selection, and
quarantine reset. There is no generic endpoint, request, command, or mutation
route. `GET /api/v1/printers`, `GET /healthz`, static asset headers, and the
top-level `{ printers: [...] }` envelope remain compatible.

## Raspberry Pi operation

The build and runtime images use the official multi-architecture Node 22
Bookworm slim image and contain no native production dependency. The build
stage runs on the builder architecture; the final target image has no `RUN`
instruction, so an ARM64 artifact can be assembled without executing target
binaries. Development dependencies are pruned before the pure-JavaScript
production modules are copied into the runtime image. The Compose port mapping
remains host-loopback-only and the root
filesystem remains read-only apart from the named configuration volume.

Start and stop commands after a reviewed deployment are:

```bash
docker compose up -d --build
docker compose stop goo-buddy
```

Before removing or replacing a volume, preserve its primary, backup, and any
quarantine files using an owner-approved backup process. This checkpoint does
not deploy to a Raspberry Pi and does not publish an image or release.

## Physical-printer gate

Synthetic tests and a simulator-only browser preview may run without additional
approval. Any actual connection to a configured non-loopback address requires
explicit owner approval in the same goal session after Goo Buddy reports the
redacted target, read-only receive behavior, and stop/rollback procedure. Until
that approval is given, no physical printer may be contacted.
