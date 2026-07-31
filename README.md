# Goo Buddy

Your self-hosted companion for Elegoo FDM printers.

> [!IMPORTANT]
> Goo Buddy is an independent, community-developed project. It is not affiliated
> with, endorsed by, or sponsored by ELEGOO.

Goo Buddy is a Raspberry Pi-hosted, local-first printer dashboard and job manager
designed to support Elegoo FDM printers through capability-based drivers. The
Pi remains online beside the printers; dashboards are opened from computers,
phones, or tablets on the trusted home network. The first implementation target
is the original Centauri Carbon running stock or OpenCentauri patched firmware.
No cloud account is required.

## Project status

Goal 0 established the architecture and simulator checkpoint. Goal 1 is now
underway with bounded, read-only SDCP v3 normalization, synthetic observation
assembly, protocol-neutral dashboard-source adapters, and a simulator-only API
and responsive dashboard, plus a synthetic-loopback-only WebSocket transport
boundary and a pure future-source authorization contract. The current tree
contains:

- a normalized, protocol-neutral printer snapshot contract;
- a deterministic Centauri Carbon simulator;
- pure normalization of already-received synthetic SDCP status and attributes;
- immutable, session-isolated synthetic observation assembly and explicit
  freshness evaluation;
- defensive, protocol-neutral dashboard views over the simulator and synthetic
  SDCP observations;
- a read-only loopback HTTP API that returns dashboard-source views from the
  deterministic simulator;
- a responsive, appliance-style browser dashboard that distinguishes current
  and last-known data, exposes only capability-backed cards, and safely renders
  all source states;
- an explicitly started and stopped read-only SDCP WebSocket receiver with
  deterministic reconnect tests against ephemeral `127.0.0.1` fixtures, not
  wired into production;
- a deterministic, versioned single-source configuration and owner-confirmation
  lifecycle with RFC1918 policy, digest binding, redacted views, and pure boot
  eligibility, with no storage or activation; and
- tests that prove simulator, SDCP normalization, observation assembly, and
  transport/dashboard/API surfaces cannot invoke printer controls.

Goal 1 is not complete. Goo Buddy still does **not** discover, connect to, or
control a physical printer.

## Compatibility direction

| Family | Planned driver | Initial status |
| --- | --- | --- |
| Centauri Carbon, stock or OpenCentauri-patched | SDCP v3 WebSocket + HTTP/MJPEG | First target |
| Centauri Carbon + CANVAS | SDCP capability extension | Contract included |
| Centauri Carbon 2 / CANVAS | MQTT-era Centauri protocol | Planned |
| Neptune 4 family | Moonraker when exposed | Planned |
| OrangeStorm Giga | Moonraker when exposed | Planned |
| COSMOS / full Klipper variants | Moonraker when exposed | Planned |
| Neptune 3 and earlier | Companion/serial adapter | Research planned |

Compatibility is capability-based. A printer without a camera, network stack,
enclosure, or multi-material hardware will not advertise those features.
Stock and OpenCentauri-patched original Centauri Carbon printers remain on the
SDCP driver; they are not treated as standard Moonraker installations. Model
names alone never imply Moonraker availability.

## Quick start

Requires Node.js 22 or newer.

```bash
npm install
npm test
npm run dev
```

Then open <http://127.0.0.1:3080>.

The development server binds to loopback by default. Do not expose an early
development build to the public internet.

## Documentation

- [Project scope](docs/PROJECT_SCOPE.md)
- [Raspberry Pi deployment contract](docs/RASPBERRY_PI.md)
- [Compatibility contract](docs/COMPATIBILITY.md)
- [Safety model](docs/SAFETY.md)
- [SDCP v3 read-only normalization contract](docs/SDCP_READ_ONLY.md)
- [SDCP synthetic observation assembly contract](docs/SDCP_OBSERVATION_ASSEMBLY.md)
- [SDCP WebSocket transport and reconnect contract](docs/SDCP_WEBSOCKET_TRANSPORT.md)
- [SDCP source configuration and authorization contract](docs/SDCP_SOURCE_AUTHORIZATION.md)
- [Read-only dashboard source adapter contract](docs/DASHBOARD_SOURCE_ADAPTERS.md)
- [Read-only dashboard design contract](docs/DASHBOARD_DESIGN.md)
- [Roadmap](docs/ROADMAP.md)
- [Current state](docs/CURRENT_STATE.md)

## Primary appliance target

- Raspberry Pi 5 with 4 GB RAM recommended
- Raspberry Pi 4 with 2 GB RAM supported as the baseline target
- 64-bit Raspberry Pi OS Lite
- ARM64 container image and native `systemd` package planned
- SSD recommended for long-term history, G-code archives, and timelapses

The current simulator checkpoint binds to loopback only. Authenticated LAN access
and first-run pairing must land before a physical-printer build is exposed to
other devices.

## License

MIT. See [LICENSE](LICENSE).
