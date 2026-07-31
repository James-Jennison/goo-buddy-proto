# Current state

## Version

`0.0.0` — pre-release foundation

## Active goal

Goal 1 — Centauri Carbon read-only integration (underway; Stage 4 simulator API
and browser projection checkpoint).

## Implemented

- Project, compatibility, and safety contracts
- Normalized printer snapshot types
- Deterministic simulated Centauri Carbon with four-slot CANVAS fixture
- Pure normalization of already-received SDCP v3 status and attribute payloads
- Immutable session-isolated assembly of synthetic SDCP observations with
  caller-driven freshness evaluation
- Protocol-neutral, defensive dashboard-source views over the deterministic
  simulator and synthetic SDCP observation assembler
- Existing loopback printer API projected through the simulator dashboard
  source, with the response envelope and safety headers preserved
- Minimal browser consumer gated on ready, connected, fresh current snapshots
  and using DOM-safe dynamic text rendering
- Synthetic coverage for payload placement, state, telemetry, identity, and
  read-only safety gates, plus ordering, reconnect, retention, recovery, and
  dashboard state and HTTP projection
- Read-only HTTP endpoint and browser dashboard
- Raspberry Pi ARM64 container and deployment contract

## Explicitly absent

- Physical printer discovery or connection
- SDCP, MQTT, Moonraker, or serial transports and request builders
- Printer mutation commands
- Persistent storage
- Authentication or LAN exposure (container remains loopback-only)

## Next gate

Review the Goal 1 Stage 4 simulator API projection, browser current-versus-
retained handling, and dynamic-content safety tests. Discovery, printer
transport, owner pairing, visual redesign, and physical-printer validation
remain separate future gates.
