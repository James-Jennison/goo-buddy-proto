# Goo Buddy contributor instructions

## Authority

- Treat `docs/PROJECT_SCOPE.md`, `docs/SAFETY.md`, and `docs/CURRENT_STATE.md`
  as project contracts.
- Never add live printer mutation commands in a read-only milestone.
- Never commit printer serial numbers, MAC addresses, LAN addresses, access
  codes, credentials, packet captures, or user G-code.

## Development

- Normalize vendor protocols behind a driver interface.
- Detect features through capabilities; do not infer them solely from model
  names.
- Keep simulator fixtures synthetic and deterministic.
- Add tests for protocol parsing, reconnect behavior, and every safety gate.
- Bind development services to loopback unless a documented LAN mode is
  explicitly enabled.

## Git

- Keep milestones bounded and independently reviewable.
- Do not push, publish a release, or enable physical-printer control without
  explicit approval.

