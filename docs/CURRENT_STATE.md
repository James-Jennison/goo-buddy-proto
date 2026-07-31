# Current state

## Version

`0.0.0` — pre-release foundation

## Active milestone

M0 — Safe foundation and simulator.

## Implemented

- Project, compatibility, and safety contracts
- Normalized printer snapshot types
- Deterministic simulated Centauri Carbon with four-slot CANVAS fixture
- Read-only HTTP endpoint and browser dashboard
- Raspberry Pi ARM64 container and deployment contract

## Explicitly absent

- Physical printer discovery or connection
- SDCP, MQTT, Moonraker, or serial transports
- Printer mutation commands
- Persistent storage
- Authentication or LAN exposure (container remains loopback-only)

## Next gate

Establish the public GitHub repository, validate the ARM64 image on Raspberry Pi
hardware, and begin an M1 design-only pairing/protocol fixture contract before
any physical-printer connection.

