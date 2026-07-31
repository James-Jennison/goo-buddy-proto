# Current state

## Version

`0.0.0` — pre-release foundation

## Active goal

Goal 1 — Centauri Carbon read-only integration (underway; Stage 3 synthetic
dashboard-source adapter checkpoint).

## Implemented

- Project, compatibility, and safety contracts
- Normalized printer snapshot types
- Deterministic simulated Centauri Carbon with four-slot CANVAS fixture
- Pure normalization of already-received SDCP v3 status and attribute payloads
- Immutable session-isolated assembly of synthetic SDCP observations with
  caller-driven freshness evaluation
- Protocol-neutral, defensive dashboard-source views over the deterministic
  simulator and synthetic SDCP observation assembler
- Synthetic coverage for payload placement, state, telemetry, identity, and
  read-only safety gates, plus ordering, reconnect, retention, recovery, and
  dashboard state projection
- Read-only HTTP endpoint and browser dashboard
- Raspberry Pi ARM64 container and deployment contract

## Explicitly absent

- Physical printer discovery or connection
- SDCP, MQTT, Moonraker, or serial transports and request builders
- Printer mutation commands
- Persistent storage
- Authentication or LAN exposure (container remains loopback-only)

## Next gate

Review the Goal 1 Stage 3 dashboard-source boundary and synthetic projection
tests. Production-dashboard wiring, discovery, transport, owner pairing, and
physical-printer validation remain separate future gates.
