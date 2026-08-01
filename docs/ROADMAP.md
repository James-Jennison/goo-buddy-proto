# Roadmap

## Goal 0 — Safe foundation and simulator

- Public-ready repository contracts
- Normalized printer and CANVAS capability types
- Deterministic read-only simulator
- Read-only local API and dashboard shell
- Safety and normalization tests

## Goal 1 — Centauri Carbon read-only integration

- Raspberry Pi ARM64 packaging and resource gates
- First-run owner pairing and authenticated LAN access
- Versioned single-source SDCP configuration and authorization lifecycle (pure
  policy plus atomic local persistence and loopback setup implemented; owner
  authentication and LAN setup remain deferred)
- Stable local hostname discovery
- UDP discovery with manual-IP fallback
- SDCP v3 WebSocket connection and reconnect state machine (synthetic-loopback
  boundary plus authorization-gated production wiring implemented; physical
  validation remains explicitly gated)
- Defensive status/attribute normalization
- Read-only job, temperature, fan, light, storage, and capability display
- Synthetic and sanitized replay tests

## Goal 2 — Camera and history

- Bounded MJPEG proxy
- Print-history synchronization
- Local SQLite persistence and retention contract

## Goal 3 — File library and guarded dispatch

- Local file archive
- Chunked upload with integrity verification
- Explicit preview/confirm/start sequence
- No automatic queue dispatch

## Goal 4 — Guarded printer controls

- Pause/resume/cancel
- Temperature, fan, light, and speed controls where advertised
- Exact-action confirmations and audit records

## Goal 5 — CANVAS

- Slot state and filament metadata
- CC1 and CC2 capability mapping
- Guarded material mapping and backup-spool settings where supported

## Goal 6 — Broader Elegoo FDM support

- Capability-detected Moonraker driver for Neptune 4, OrangeStorm Giga, other
  Moonraker-capable Elegoo printers, and COSMOS/full Klipper variants only when
  Moonraker is actually exposed
- Centauri Carbon 2 driver
- Companion-host research and prototype for earlier Neptune generations

Original Centauri Carbon printers using stock or OpenCentauri-patched firmware
remain on the SDCP path. Marketing model names do not imply Moonraker support.

## Goal 7 — Operations

- Multi-printer dashboard and queue
- Filament inventory and cost tracking
- Notifications, backups, roles, and authenticated LAN mode
- Raspberry Pi update, rollback, storage-health, and backup workflows
