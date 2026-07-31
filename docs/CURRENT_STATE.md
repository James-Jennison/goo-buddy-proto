# Current state

## Version

`0.0.0` — pre-release foundation

## Active goal

Goal 1 — Centauri Carbon read-only integration (underway; Stage 5 responsive
read-only dashboard checkpoint).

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
- SDCP, MQTT, Moonraker, or serial transports and request builders
- Console commands, macros, configuration editing, update operations, or
  fabricated Klipper/Moonraker data
- Printer mutation commands
- Persistent storage
- Authentication or LAN exposure (container remains loopback-only)

## Next gate

Review the Goal 1 Stage 5 responsive dashboard, renderer state coverage,
accessibility, and viewport behavior. Discovery, printer transport, owner
pairing, physical-printer validation, and any control surface remain separate
future gates.
