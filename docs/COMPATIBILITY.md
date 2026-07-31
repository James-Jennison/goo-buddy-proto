# Compatibility contract

Support is defined by driver and capability, not marketing family alone.

| Driver ID | Intended family | Transport | Status |
| --- | --- | --- | --- |
| `simulated.centauri-v1` | Synthetic CC1 + optional CANVAS | In-process | Implemented |
| `elegoo.sdcp-v3` | Centauri Carbon with stock or OpenCentauri-patched firmware | UDP, WebSocket, HTTP, MJPEG | Planned Goal 1 |
| `elegoo.centauri-mqtt` | Centauri Carbon 2 family | MQTT and HTTP | Research planned |
| `moonraker` | Neptune 4, OrangeStorm Giga, and COSMOS/full Klipper variants that actually expose Moonraker | HTTP and WebSocket | Planned |
| `companion.serial` | Neptune 3 and earlier | USB serial via companion host | Research planned |

Stock and OpenCentauri-patched original Centauri Carbon printers continue
through the SDCP driver. OpenCentauri compatibility does not mean the printer is
a standard Moonraker installation. COSMOS or other full-Klipper variants are
Moonraker candidates only when Moonraker is actually exposed. Neptune 4,
OrangeStorm Giga, and other Moonraker-capable Elegoo printers are candidates for
the future Moonraker driver.

Model names alone never establish Moonraker availability or grant a capability.
Driver selection must be confirmed from the available platform and transport;
feature surfaces remain capability-gated after selection.

## CANVAS

CANVAS is modeled as the `multi_material` capability. It is not tied to the CC2
driver: the original Centauri Carbon may also advertise CANVAS when supported by
its installed firmware. The normalized contract supports slot identity, color,
material, load state, RFID presence, and active slot. Fields unavailable from a
particular firmware remain absent rather than guessed.

COSMOS currently has its own compatibility constraints. Goo Buddy must report
what the connected firmware exposes and must not promise CANVAS control merely
because CANVAS hardware is installed.
