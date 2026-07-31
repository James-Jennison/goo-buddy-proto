# Current state

## Version

`0.0.0` — pre-release foundation

## Active goal

Goal 1 — Centauri Carbon read-only integration (underway; Stage 7 pure
single-source configuration, authorization, and lifecycle checkpoint).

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

- Physical printer discovery or connection
- Production SDCP transport wiring, configured printer-LAN endpoints, and any
  MQTT, Moonraker, or serial transport
- Configuration persistence, owner authentication, endpoint activation, and
  automatic production reconnect
- UDP discovery and every SDCP request or command builder
- Console commands, macros, configuration editing, update operations, or
  fabricated Klipper/Moonraker data
- Printer mutation commands
- Persistent storage
- Authentication or LAN exposure (container remains loopback-only)

## Next gate

Review the Goal 1 Stage 7 single-source schema, RFC1918 policy, canonical digest,
confirmation lifecycle, redaction, transition table, and pure boot decision.
Persistence, owner authentication, discovery, production source wiring,
endpoint activation, physical-printer validation, and every control surface
remain separate future gates.
