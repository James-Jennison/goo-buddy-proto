# SDCP WebSocket transport and reconnect contract

Goal 1, Stage 6 adds a bounded, read-only WebSocket receiver around the Stage 2
observation assembler and Stage 3 dashboard-source adapter. It is validated only
against synthetic servers bound to `127.0.0.1` on ephemeral ports. The production
HTTP server and dashboard remain deterministic-simulator-only.

## Dependency decision

The transport and synthetic server use the pinned pure-JavaScript `ws` package.
Node 22 supplies a WebSocket client, but it does not supply the matching synthetic
server and strict `maxPayload` boundary needed by this checkpoint. `ws` has no
required native build; its `bufferutil` and `utf-8-validate` accelerators are
optional and are not installed. `@types/ws` is pinned as a development-only type
package.

## Explicit lifecycle

Creating a transport validates configuration and allocates local state only. It
does not open a socket. `start()` is the only connection trigger. Calling it
again while the transport is active is a no-op. `stop()` is idempotent, cancels
all scheduled work, terminates an active or connecting socket, and permanently
prevents that transport instance from restarting.

The sanitized transport view can report:

| Phase | Meaning |
| --- | --- |
| `disconnected` | Not started, or the reconnect limit was reached |
| `connecting` | The initial WebSocket handshake is in progress |
| `waiting` | Connected, but the new session lacks status or attributes |
| `ready` | Same-session status and attributes produced a current normalized snapshot |
| `stale` | Explicit scheduled freshness evaluation moved the snapshot to retained data |
| `reconnecting` | A bounded retry is scheduled or connecting |
| `invalid` | Clock, session, frame, message, or normalization input failed closed |
| `stopped` | Explicit stop completed and retries are permanently suppressed |

The view contains only lifecycle state, reconnect attempt number, a concise issue
or inbound disposition, and a defensive `DashboardSourceView`. It never contains
the endpoint, WebSocket object, raw frame, protocol `MainboardID`, or private
session ID.

## Endpoint policy

Stage 6 accepts only this canonical form:

```text
ws://127.0.0.1:<explicit-port>/websocket
```

The literal IPv4 loopback address, explicit port, and exact `/websocket` path are
required. DNS names (including `localhost`), IPv6, other IPv4 addresses,
alternate numeric spellings, default ports, queries, fragments, credentials,
other schemes, and other paths are rejected before a transport object is
created. Redirect following is disabled. No proxy or custom connection agent is
accepted or read from configuration or the environment.

This is a synthetic execution policy, not a production printer endpoint policy.
Discovery, configured LAN endpoints, and physical-printer validation require
separate reviewed goals.

## Inbound boundary

The public SDCP reference documents `sdcp/status/{MainboardID}` and
`sdcp/attributes/{MainboardID}` as pushed topics. Stage 6 accepts only text JSON
messages with one of those exact topic shapes. The parsed, already-received
object is timestamped by the injected clock and passed through
`observeSdcpDashboardSource`; the transport does not duplicate normalization,
session assembly, retention, or dashboard projection logic.

The default limits are:

- 64 KiB maximum WebSocket frame/message payload enforced by `ws`;
- 32 KiB maximum decoded text message before JSON parsing; and
- 5 seconds for the opening handshake.

Callers may lower or raise these finite positive limits within the validated
relationship that the decoded limit cannot exceed the frame limit. Compression
is disabled, UTF-8 validation remains enabled, and binary frames are rejected.
Malformed JSON, oversized decoded text, binary frames, and normalization
failures enter a concise invalid condition without exposing or reflecting input.
The last valid normalized snapshot stays private and can reappear only through
the adapter's existing retained-data rules.

Response, request, command, notice, and error topics are categorized and ignored.
Unknown topics are categorized and ignored. Application-level `ping` and `pong`
text is ignored. None of these messages is executed or reflected.

## Outbound boundary

The transport exposes no send, write, request, command, subscription, or
acknowledgement API and calls no WebSocket application-data send method. It does
not emit discovery `M99999`, SDCP `Cmd` 0 or 1, heartbeat text, refreshes,
attribute requests, G-code, subscriptions, acknowledgements, or mutations.

The `ws` library necessarily performs the HTTP upgrade and WebSocket framing. It
may send close control frames and automatically answer a WebSocket protocol ping
with a protocol pong. These control-plane frames are library-required WebSocket
behavior, not SDCP application messages; synthetic tests prove that no client
application message is received by the server.

## Reconnect contract

Retries occur only after an unexpected close or bounded connection failure.
The caller provides an attempt limit, base delay, maximum delay, and
reset-after-stable duration. Reconnect attempt `N` uses:

```text
min(maximumDelay, baseDelay × 2^(N-1)) × (0.5 + 0.5 × jitter)
```

The injected jitter source is bounded to `[0, 1]`, so each delay is between half
and all of the capped exponential value. The attempt limit counts retries after
the initial attempt. A connection that stays open for the configured stable
duration resets the consecutive-attempt counter. The scheduler, clock, session
ID factory, and jitter source are injectable for deterministic tests.

Only one socket or pending retry may exist. Each successful connection obtains a
new caller-generated opaque local session ID and starts a new adapter session.
`MainboardID` is never used for local printer or session identity. Disconnect
closes the prior session; reconnect cannot combine its observations with the new
session and cannot report readiness until new same-session status and attributes
arrive.

## Stage exclusions

Stage 6 adds no production dashboard-source wiring, UDP discovery, public or LAN
endpoint support, redirect, proxy, SDCP request builder, printer command,
mutation, persistence, environment expansion, raw-frame logging, deployment, or
physical-printer contact.
