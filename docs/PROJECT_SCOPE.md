# Project scope

## Product statement

Goo Buddy is a Raspberry Pi-hosted, local-first management application for
Elegoo FDM printers. It provides one normalized interface over printer families
that use different local protocols. The Pi is the always-on control plane; users
interact through a browser on another trusted-LAN device.

## Initial product boundary

The first supported printer is the original Centauri Carbon using stock or
OpenCentauri patched firmware. Initial live integration will be read-only.

The application is designed for multiple printers, but the first operational
release may support one configured printer. Multi-printer storage identifiers
must nevertheless be stable from the beginning.

The primary appliance target is ARM64 Raspberry Pi OS Lite. Development remains
portable to Linux on x86-64, but packaging and resource budgets are evaluated
against Raspberry Pi 4 and Raspberry Pi 5 hardware.

## Capability model

Printer support is described through detected capabilities, including:

- temperature reporting;
- job status and progress;
- camera streaming;
- file transfer;
- job control;
- motion and calibration;
- enclosure lighting and fans;
- print history; and
- multi-material systems such as CANVAS.

Model names may select a candidate driver, but cannot grant a capability.

## Non-goals for the initial milestones

- public-internet exposure;
- cloud accounts or telemetry;
- server-side slicing;
- AI failure detection;
- unattended control of a physical printer;
- bypassing vendor authentication; or
- installing third-party services on a printer's resource-limited controller.
