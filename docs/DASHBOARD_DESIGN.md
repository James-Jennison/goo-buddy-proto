# Read-only dashboard design contract

Goal 1, Stage 5 establishes Goo Buddy's first responsive appliance interface.
It consumes only `DashboardSourceView` from the existing loopback API and keeps
the production source deterministic-simulator-only.

## Visual and navigation boundary

- The interface uses an original dark graphite/navy system with Goo green for
  primary status and cyan for informational status.
- System fonts, local CSS, and local JavaScript are the only presentation
  assets. No framework, external font, CDN, or image feed is required.
- The left navigation collapses on desktop and becomes a keyboard-accessible
  menu on smaller screens. Dashboard is the only active destination.
- Settings is an active loopback owner-setup destination in the first alpha.
  Printers, Console, Files, History, CANVAS, and Machine remain unavailable;
  Console and Machine are explicitly marked `Planned`.
- Cards reflow from a dense desktop grid to a single-column mobile layout. The
  navigation must not cover content while closed and the page must not overflow
  horizontally.

## Data presentation

The browser renders a normalized snapshot as current only when the view is
`ready`, `connected`, `fresh`, has `summarySource: "current"`, and contains
`currentSnapshot`.

A stale or disconnected `retainedSnapshot` may be displayed only as explicitly
last-known data. It is labeled as not current in the dashboard banner and source
status. Waiting, disconnected without retained data, invalid, empty API,
loading, and API-error states use deliberate state panels without fabricated
printer values.

Cards are capability-driven:

- current job requires `job_status`;
- temperatures require `temperature`;
- CANVAS requires `multi_material`; and
- the camera placeholder requires `camera` and always says that video is
  unavailable rather than fabricating a stream.

Printer details, reported capabilities, and toolhead position remain visible as
read-only information cards. The human-readable driver/platform label is
derived only from `DashboardSourceView.driverId`; model or firmware names never
select or imply a driver. Missing optional values are shown as unavailable. The
simulator's CANVAS slots are labeled as synthetic. The UI never maps ticks to
elapsed or remaining time and never invents Pi health, transport, or hardware
state.

## Future Klipper and Moonraker surfaces

The dashboard contract is protocol-neutral so a future Moonraker driver can
project the same `DashboardSourceView` states. Separate future goals may expose
the following surfaces only when the connected driver reports the required
capabilities:

- G-code console;
- macros;
- bed mesh;
- MCU and host information;
- exclude objects;
- configuration and update status;
- Moonraker files and history; and
- optional Spoolman integration.

These are roadmap affordances, not Stage 5 features. This checkpoint adds no
Moonraker transport, G-code submission, macro execution, configuration editing,
update operation, or fabricated Klipper data.

## Safety and accessibility

All API-derived strings are assigned with DOM construction and `textContent`.
The dashboard does not use HTML-string injection. Semantic header, navigation,
main, section, article, heading, definition-list, status, and progress elements
provide structure. Focus indicators are visible, status text accompanies color,
the mobile menu supports Escape, and reduced-motion preferences disable
non-essential animation.

The first alpha adds local persistence, a protected Settings surface, explicit
source selection, and authorization-gated read-only SDCP reception. It adds no
discovery, request builder, command, printer mutation, raw-payload logging,
physical-printer contact, or synthetic production-state selector.
`GET /api/v1/printers`, `GET /healthz`, loopback defaults, no-store caching, and
nosniff headers remain compatible.
