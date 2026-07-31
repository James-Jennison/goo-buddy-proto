# Raspberry Pi deployment contract

## Role

The Raspberry Pi is Goo Buddy's always-on appliance. It maintains local printer
connections and owns configuration, history, queues, filament data, and backups.
No Goo Buddy software is installed on the printer controller.

## Supported baseline

| Component | Baseline | Recommended |
| --- | --- | --- |
| Board | Raspberry Pi 4, 2 GB | Raspberry Pi 5, 4 GB |
| OS | 64-bit Raspberry Pi OS Lite | Latest supported 64-bit Raspberry Pi OS Lite |
| Storage | 16 GB high-endurance microSD | USB 3 or NVMe SSD |
| Network | 2.4/5 GHz Wi-Fi | Wired Ethernet |
| Runtime | ARM64 container | Signed ARM64 release container |

Pi 3 may be evaluated for monitoring-only use after performance measurements.
Pi 1, original Pi Zero, and 32-bit Raspberry Pi OS are outside the supported
baseline. Docker's current direction also favors the fully supported ARM64
Debian packages over the deprecated 32-bit Raspberry Pi path.

## Network topology

```text
Browser ── trusted LAN ──> Raspberry Pi / Goo Buddy ── printer LAN ──> Elegoo FDM printer
```

The browser never needs direct printer credentials. Goo Buddy must not route raw
printer control endpoints to the browser or public internet.

## Storage

Configuration and database writes must be atomic. High-write features such as
camera snapshots, timelapses, and detailed telemetry require retention limits.
The product must report low-disk conditions before accepting new archives or
print jobs.

## Installation paths

1. Docker Compose is the first supported installation path.
2. A native Debian package with a hardened `systemd` unit is planned after the
   service and storage contracts stabilize.
3. Prebuilt appliance images are deferred until update signing and recovery are
   designed.

## Resource gates

Release validation will measure idle and active memory, CPU during status and
camera workloads, database size, image size, restart recovery, and power-loss
safe persistence. Server-side slicing and AI workloads will not run on the Pi in
the initial product.

