# SDCP v3 read-only normalization contract

Goal 1, Stage 1 adds only a pure normalization boundary for original Centauri
Carbon and OpenCentauri-compatible status data. It accepts a Goo Buddy-local
printer ID, an observation timestamp, an already-received unknown status
payload, and an optional already-received unknown attributes payload. It does
not discover printers, open connections, build requests, send commands, persist
data, read environment variables, or expose printer mutations.

The protocol basis is the
[OpenCentauri SDCP API reference](https://docs.opencentauri.cc/software/api/).
That public reference documents the status and attribute fields, numeric machine
and print states, `CurrentTicks`/`TotalTicks`, temperature pairs, the
comma-separated `CurrenCoord` field, and an advertised `Capabilities` array.

## Documented normalization

- `Name`, `MachineName`, and `FirmwareVersion` become display name, model, and
  firmware. All three are required. `MainboardID` is never a public snapshot ID;
  the caller-supplied Goo Buddy-local ID is always used.
- Machine state `0` is idle, `1` is printing, and `3` is calibrating. Print
  states `5` and `6` become paused. A non-zero print error, an unknown code, an
  unsupported neutral-state mapping, or an ambiguous machine-state array becomes
  `error`.
- Nozzle, hotbed, and enclosure temperature pairs map to nozzle, bed, and
  chamber readings only when both values are finite numbers.
- A valid job needs a non-empty filename and enough valid tick or layer data to
  calculate progress. The dimensionless `CurrentTicks / TotalTicks` ratio takes
  precedence, with the layer ratio as a fallback.
- `CurrenCoord` maps a valid comma-separated X/Y/Z triple to the protocol-neutral
  toolhead position. Partial, extra, empty, or non-finite coordinate values are
  omitted rather than coerced.
- The reference's advertised `FILE_TRANSFER`, `PRINT_CONTROL`, and
  `VIDEO_STREAM` examples map to file transfer, job control, and camera
  capabilities.

## Compatibility allowances

The reference notes flexible field locations. The normalizer therefore accepts
direct status/attribute records, root `Status`/`Attributes` containers, and those
containers beneath `Data` wrappers. It also accepts the corrected
`CurrentCoord` spelling after checking the documented `CurrenCoord` spelling.
The reference names `CurrentTicks` and `TotalTicks` but does not document their
unit. Stage 1 uses them only as a dimensionless progress ratio. Mapping ticks to
`elapsedSeconds`, `remainingSeconds`, or any other unit-specific field is
deferred until authoritative documentation or sanitized, documented physical
observations establish the unit. Non-singleton machine-state arrays are treated
as ambiguous and become `error`.

The corrected `CurrentCoord` spelling is a string-form compatibility allowance.
Object coordinates are not documented by the reference and are not normalized
in Stage 1.

Capability matching tolerates case plus spaces or hyphens, but still requires an
exact recognized token; aliases for temperature, job status, motion, enclosure,
history, and multi-material features are compatibility allowances. CANVAS,
MULTI_MATERIAL, and MATERIAL_STATION are the only recognized multi-material
tokens. Model names never grant capabilities.

## CANVAS boundary

The public protocol reference does not currently establish a trustworthy CANVAS
slot-record contract. An explicit recognized advertisement may therefore expose
the `multi_material` capability, but Stage 1 always leaves `slots` empty and
does not claim active-slot, material, RFID, color, or load-state data.
