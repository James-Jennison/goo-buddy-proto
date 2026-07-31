# Compatibility contract

Support is defined by driver and capability, not marketing family alone.

| Driver ID | Intended family | Transport | Status |
| --- | --- | --- | --- |
| `simulated.centauri-v1` | Synthetic CC1 + optional CANVAS | In-process | Implemented |
| `elegoo.sdcp-v3` | Centauri Carbon / patched OpenCentauri | UDP, WebSocket, HTTP, MJPEG | Planned Goal 1 |
| `elegoo.centauri-mqtt` | Centauri Carbon 2 family | MQTT and HTTP | Research planned |
| `moonraker` | Neptune 4 family, OrangeStorm Giga, COSMOS | HTTP and WebSocket | Planned |
| `companion.serial` | Neptune 3 and earlier | USB serial via companion host | Research planned |

## CANVAS

CANVAS is modeled as the `multi_material` capability. It is not tied to the CC2
driver: the original Centauri Carbon may also advertise CANVAS when supported by
its installed firmware. The normalized contract supports slot identity, color,
material, load state, RFID presence, and active slot. Fields unavailable from a
particular firmware remain absent rather than guessed.

COSMOS currently has its own compatibility constraints. Goo Buddy must report
what the connected firmware exposes and must not promise CANVAS control merely
because CANVAS hardware is installed.
