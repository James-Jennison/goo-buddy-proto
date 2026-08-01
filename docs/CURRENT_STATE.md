# Current state

## Version

`0.0.0` — pre-release foundation

## Active goal

Goal 1 — Centauri Carbon read-only integration (first loopback-only alpha
vertical slice implemented; physical validation remains gated).

## Implemented

- Project, compatibility, and safety contracts
- Normalized printer snapshot types
- Deterministic simulated Centauri Carbon with four-slot CANVAS fixture
- Pure normalization of already-received SDCP v3 status and attribute payloads
- Immutable session-isolated assembly of synthetic SDCP observations with
  caller-driven freshness evaluation
- Protocol-neutral, defensive dashboard-source views over the deterministic
  simulator and synthetic SDCP observation assembler
- Explicitly started/stopped read-only SDCP WebSocket transport restricted to
  canonical literal-loopback endpoints, with bounded frame/message sizes and
  deterministic reconnect policy
- Pure, versioned single-source SDCP configuration and authorization lifecycle
  with strict RFC1918 policy, exact SHA-256 confirmation binding, redacted
  projections, and durable-evidence boot eligibility
- Atomic versioned configuration persistence with `0700`/`0600` permissions,
  fsync/rename writes, prior-version backup recovery, a fail-closed migration
  boundary, and deterministic corruption quarantine
- Protected loopback setup API and responsive Settings UI for one manual RFC1918
  Centauri address, exact owner confirmation, enable/disable/revoke, recovery,
  and explicit simulator or authorized-printer mode selection
- Authorization-capability-gated production SDCP activation with no direct URL
  input, plus fail-closed restart, edit, revocation, corruption, and durable
  evidence handling
- Live SDCP status/attributes projected through the existing normalizer,
  assembler, adapter, printer API, and protocol-neutral dashboard
- Existing loopback printer API projected through the simulator dashboard
  source, with the response envelope and safety headers preserved
- Responsive appliance dashboard with compact capability-backed cards,
  collapsible navigation, explicit current-versus-last-known presentation, and
  DOM-safe dynamic text rendering
- Protocol-neutral driver/platform presentation derived from the dashboard
  source driver ID, plus visibly unavailable planned Console and Machine
  destinations for future capability-gated drivers
- Deliberate loading, waiting, stale, disconnected, invalid, empty, and API-error
  states with synthetic deterministic renderer coverage
- Synthetic coverage for payload placement, state, telemetry, identity, and
  read-only safety gates, plus ordering, reconnect, retention, recovery, and
  dashboard state and HTTP projection
- Read-only HTTP endpoint and browser dashboard
- Raspberry Pi ARM64 container and deployment contract

## Explicitly absent

- Physical printer discovery, contact, or validation
- Owner authentication, pairing, or LAN dashboard exposure
- MQTT, Moonraker, serial transport, or UDP discovery
- UDP discovery and every SDCP request or command builder
- Console commands, macros, configuration editing, update operations, or
  fabricated Klipper/Moonraker data
- Printer mutation commands
- Printer controls, generic send/request APIs, and SDCP Cmd 0/Cmd 1 requests
- Authenticated LAN exposure (Compose publishes only to host loopback)

## Next gate

Review the complete local alpha, its storage recovery behavior, loopback setup
protection, authorization-only transport activation, live source state handling,
clean shutdown, and ARM64 build evidence. The next separate gate is explicit,
supervised physical read-only validation against one owner-approved redacted
endpoint. Discovery, LAN authentication, releases, deployments, and every
control surface remain future work.
