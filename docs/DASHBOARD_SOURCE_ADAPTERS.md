# Read-only dashboard source adapters

Goal 1, Stage 3 defines a small protocol-neutral boundary between read-only
printer drivers and future Goo Buddy dashboards. Dashboard code can consume one
`DashboardSourceView` without knowing whether normalized data came from the
deterministic simulator or from synthetic SDCP observation replay.

This checkpoint does not wire or redesign the production dashboard. It also
does not receive data from a printer.

## Shared view

Every source view reports a driver ID, phase, connection state, freshness state,
and capability list. A valid Goo Buddy-local printer ID and normalized snapshot
metadata are included where available. Snapshot metadata consists of display
name, model, firmware, capabilities, and the normalized observation timestamp.

The view has five protocol-neutral phases:

| Phase | Connection | Freshness | Snapshot exposure |
| --- | --- | --- | --- |
| `disconnected` | `disconnected` | `unavailable` | No current snapshot; a prior valid snapshot may appear only as retained |
| `waiting` | `connected` | `waiting` | No snapshot or identity metadata |
| `ready` | `connected` | `fresh` | `currentSnapshot` with `summarySource: "current"` |
| `stale` | `connected` | `stale` | No current snapshot; `retainedSnapshot` has `retentionReason: "stale"` and `summarySource: "retained"` |
| `invalid` | Derived from whether Stage 2 still has an active session | `invalid` | No current or retained snapshot |

After an accepted disconnect, a prior valid snapshot may appear only as
`retainedSnapshot` with `retentionReason: "disconnected"`. Retained identity and
capability summaries are marked by `summarySource: "retained"`; they never make
the view ready. `lastObservationAt` is the timestamp of the normalized current
or retained snapshot. It remains absent while incomplete observations are
waiting because raw observation details are not a dashboard contract.

Errors are reduced to the non-sensitive categories `configuration`,
`observation`, `clock`, `identity`, or `normalization`. Driver-specific error
codes, session IDs, status and attribute payloads, and diagnostic payload
content are not returned.

## Adapter API

The runtime API contains only these read-only functions:

- `createSimulatorDashboardSource` obtains the existing deterministic simulator
  snapshot and exposes it as a ready source.
- `createSdcpDashboardSource` creates the existing Stage 2 assembler with a
  Goo Buddy-local printer ID and caller-supplied stale threshold.
- `observeSdcpDashboardSource` passes an already-received synthetic session,
  status, or attribute observation to Stage 2.
- `evaluateSdcpDashboardFreshness` passes a caller-supplied session ID and
  evaluation timestamp to Stage 2.
- `disconnectSdcpDashboardSource` records a caller-supplied synthetic disconnect
  through Stage 2.
- `getDashboardSourceView` returns the shared protocol-neutral projection.

The SDCP adapter calls `createSdcpObservationAssembler`,
`applySdcpObservation`, and `getSdcpObservationView`. It does not reproduce
Stage 1 payload normalization or Stage 2 ordering, session isolation,
reconnect, retention, invalid-state, or freshness rules. In particular, stale
still begins exactly at `age >= staleAfterMs`, and a new session still requires
fresh same-session status and attributes.

Source state is encapsulated, transitions return new source handles, and every
returned snapshot and capability collection is a defensive copy. Changing a
view cannot change a later view or the underlying assembler/simulator state.

The simulator's four-slot CANVAS data remains an explicitly synthetic Goal 0
fixture. The SDCP adapter preserves the Stage 1 boundary: advertised CANVAS has
an empty slot list, and undocumented `CurrentTicks`/`TotalTicks` provide only a
dimensionless progress ratio, never elapsed or remaining seconds.

## Exclusions

Stage 3 adds no UDP, WebSocket, printer-facing HTTP, MQTT, serial, discovery,
polling, connection, `M99999`, SDCP request or command builder, printer mutation,
timer, implicit clock, persistence, environment read, raw-payload logging,
address, credential, production-dashboard wiring, or physical-printer contact.
