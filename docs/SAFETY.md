# Safety model

Goo Buddy controls machinery containing heaters and moving components. Safety is
a product requirement, not a UI enhancement.

## Milestone gates

1. Simulator-only milestones cannot open network connections to printer ports.
2. The first physical-printer milestone is read-only.
3. Mutation support requires a separate command interface and explicit tests.
4. Destructive or hazardous actions require confirmation bound to the exact
   printer, action, parameters, and a short expiry.
5. A reconnect cannot replay a previously requested mutation.
6. Unknown firmware or capability states fail closed.

## Data handling

- Printer identifiers and LAN addresses are local configuration data.
- Logs redact access codes, serial numbers, MAC addresses, and sensitive paths.
- Packet captures and real print files are never repository fixtures.
- Synthetic fixtures use obviously non-real identifiers and addresses.

## Network boundary

Development and the M0 container bind to `127.0.0.1`. Authenticated LAN mode
requires first-run owner pairing, secure session cookies, CSRF protection, and
rate limits before it may be enabled. Printer-facing connections and user-facing
HTTP listeners remain separate trust boundaries. Direct public exposure is
unsupported.
