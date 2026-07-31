# SDCP synthetic observation assembly contract

Goal 1, Stage 2 adds a pure, immutable state machine around the Stage 1 SDCP
normalizer. It assembles caller-supplied, already-received observations for
synthetic replay and future transport boundaries. It does not receive data from
a printer itself.

The public API has three runtime functions:

- `createSdcpObservationAssembler` accepts a Goo Buddy-local printer ID and a
  positive finite stale threshold in milliseconds.
- `applySdcpObservation` accepts one caller-timestamped event and returns a new
  assembler plus a deterministic disposition. It does not mutate its input.
- `getSdcpObservationView` returns dashboard-safe state containing normalized
  snapshots only. Raw status and attribute payloads are never returned.

Supported events explicitly start a session, observe status, observe
attributes, record a disconnect, or evaluate freshness. Session IDs and every
timestamp come from the caller. The assembler does not read the system clock or
schedule timers.

## State model

| State | Meaning | Snapshot exposure |
| --- | --- | --- |
| `disconnected` | No active session, including after an accepted disconnect | A prior valid snapshot may be exposed only as `retainedSnapshot` with `retentionReason: "disconnected"` |
| `waiting_for_status` | The active session has no accepted status; attributes may already be present | None |
| `waiting_for_attributes` | The active session has status but no accepted attributes | None |
| `ready` | Same-session status and attributes passed the Stage 1 normalizer and are fresh | `currentSnapshot` only |
| `stale` | The latest explicit freshness evaluation reached the stale boundary | The valid snapshot moves to `retainedSnapshot` with `retentionReason: "stale"`; no current snapshot is exposed |
| `invalid` | Configuration, time, payload cloning, or normalization failed closed | None |

The last valid snapshot is kept internally across invalid input so invalid data
cannot corrupt it. It is visible only in `stale` or `disconnected`, never as
current readiness. Starting or reconnecting with a new session hides retained
data while waiting and requires new same-session status and attributes before
returning to `ready`.

## Session isolation

- A session begins only through `session_started` with a non-empty caller ID and
  valid timestamp.
- Status and attributes can arrive in either delivery order. Their observation
  timestamps can also be out of delivery order, provided each belongs to the
  active session and is not older than that session's start or a newer
  observation of the same kind.
- Starting a new unique session closes and supersedes the active session and
  clears its pending observations. Payloads from the superseded session cannot
  combine with the new session.
- Disconnect closes the active session. Closed session IDs cannot be reused;
  reconnect requires a new unique ID.
- Events for never-started IDs return `unknown_session`. Events for superseded
  or disconnected IDs return `closed_session`. Both leave state unchanged.

## Ordering and equal timestamps

Every transition returns one of `accepted`, `duplicate`, `older`,
`unknown_session`, `closed_session`, or `invalid`.

- Identifier and timestamp validation happens before session routing, so an
  invalid event fails closed even if its session ID would otherwise be unknown
  or closed.
- An observation older than the session start or the accepted observation of
  the same kind returns `older` and is ignored.
- Equal timestamps use first-write-wins within each observation kind. A repeated
  status or repeated attributes timestamp returns `duplicate`, even if its raw
  payload differs.
- Status and attributes are independent kinds and may share an equal timestamp;
  this still forms a valid pair.
- Repeating the active session start or an equal freshness evaluation is a
  duplicate. A disconnect or a new session boundary may occur at the same time
  as the latest observation and is accepted because the control event is
  explicit.
- A freshness evaluation earlier than accepted session activity or an earlier
  freshness evaluation fails closed as `clock_regression`. A new session start
  earlier than the active session's latest observation or evaluation also fails
  closed. Delayed data observations instead use the documented `older` rule.

## Freshness boundary

The stale threshold must be a positive finite number. Freshness changes only on
an explicit `freshness_evaluated` event. The assembled observation time is the
later of the accepted status and attribute timestamps.

Given evaluation time `E`, assembled observation time `O`, and threshold `T`:

- `E - O < T` is `ready`;
- `E - O >= T` is `stale`.

The snapshot is therefore fresh immediately before the boundary and stale
exactly at and after it. An evaluation before accepted activity is a clock
regression. A newer valid same-session observation after the prior evaluation
can recover stale state to `ready`; no implicit clock advancement occurs.

## Validation and recovery

Payloads are defensively cloned when accepted and kept private. Once both halves
exist, assembly calls `normalizeSdcpSnapshot`; Stage 2 does not duplicate or
weaken Stage 1 parsing. A failed pair discards the triggering observation,
enters `invalid`, and preserves the last valid normalized snapshot. A newer
valid replacement, valid freshness evaluation over the preserved pair, or a
valid new session can recover as appropriate. Invalid assembler configuration
requires creating a new assembler with valid inputs.

Stage 1 safety rules remain intact: `CurrentTicks`/`TotalTicks` are used only as
a dimensionless progress ratio, unit-specific elapsed/remaining fields stay
absent, and an advertised CANVAS capability still produces an empty slot list.

## Exclusions

Stage 2 contains no UDP, WebSocket, HTTP, MQTT, serial, discovery, `M99999`, SDCP
request or command builders, printer mutation interface, persistence, timers,
environment reads, raw-payload logging, dashboard redesign, or physical-printer
contact.
