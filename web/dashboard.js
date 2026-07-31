const CAPABILITY_LABELS = Object.freeze({
  temperature: "Temperature",
  job_status: "Job status",
  camera: "Camera",
  file_transfer: "File transfer",
  job_control: "Job control",
  motion: "Motion",
  enclosure: "Enclosure",
  history: "History",
  multi_material: "Multi-material"
});

const ERROR_LABELS = Object.freeze({
  configuration: "The dashboard source configuration is invalid.",
  observation: "The latest source observation was invalid.",
  clock: "The source reported an invalid time sequence.",
  identity: "The source identity is incomplete.",
  normalization: "The source data could not be normalized safely."
});

const STATE_LABELS = Object.freeze({
  offline: "Offline",
  idle: "Idle",
  printing: "Printing",
  paused: "Paused",
  calibrating: "Calibrating",
  error: "Error"
});

const DRIVER_TOKEN_LABELS = Object.freeze({
  companion: "Companion",
  elegoo: "Elegoo",
  klipper: "Klipper",
  moonraker: "Moonraker",
  mqtt: "MQTT",
  sdcp: "SDCP",
  serial: "Serial",
  simulated: "Simulator",
  simulator: "Simulator"
});

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function element(documentRef, tagName, className, text) {
  const node = documentRef.createElement(tagName);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function formatDecimal(value, digits = 1) {
  const number = finiteNumber(value);
  return number === undefined ? "—" : number.toFixed(digits).replace(/\.0+$/, "");
}

function formatPercent(value) {
  const number = finiteNumber(value);
  if (number === undefined) return "—";
  const rounded = Math.round(number * 10) / 10;
  return `${rounded.toString()}%`;
}

function boundedPercent(value) {
  const number = finiteNumber(value);
  return number === undefined ? undefined : Math.min(100, Math.max(0, number));
}

function formatTemperature(value) {
  const number = finiteNumber(value);
  return number === undefined ? "—" : `${formatDecimal(number)} °C`;
}

function formatCoordinate(value) {
  const number = finiteNumber(value);
  return number === undefined ? "—" : formatDecimal(number, 2);
}

function formatTimestamp(value) {
  if (typeof value !== "string" || value.trim() === "") return "Unavailable";
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return "Unavailable";
  return new Date(milliseconds).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

function safeText(value, fallback = "Unavailable") {
  return typeof value === "string" && value.trim() !== "" ? value : fallback;
}

function driverPlatformLabel(value) {
  if (typeof value !== "string" || value.trim() === "") return "Unavailable";
  return value
    .trim()
    .split(/[._-]+/u)
    .filter((token) => token !== "")
    .map((token) => {
      const normalized = token.toLowerCase();
      if (DRIVER_TOKEN_LABELS[normalized] !== undefined) {
        return DRIVER_TOKEN_LABELS[normalized];
      }
      if (/^v\d+$/u.test(normalized)) return normalized;
      return `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)}`;
    })
    .join(" ");
}

function safeCapabilities(view) {
  return Array.isArray(view?.capabilities)
    ? view.capabilities.filter((capability) => typeof capability === "string")
    : [];
}

function sourceStateText(view) {
  const connection = view?.connectionState === "connected" ? "Connected" : "Disconnected";
  const freshness = {
    unavailable: "Unavailable",
    waiting: "Waiting",
    fresh: "Fresh",
    stale: "Stale",
    invalid: "Invalid"
  }[view?.freshnessState] ?? "Unknown";
  return `${connection} · ${freshness}`;
}

function card(documentRef, id, eyebrow, title, chipText) {
  const article = element(documentRef, "article", "dashboard-card");
  article.setAttribute("data-card", id);
  article.setAttribute("aria-labelledby", `card-${id}-title`);

  const header = element(documentRef, "header", "card-header");
  const titleGroup = element(documentRef, "div", "card-title");
  titleGroup.append(
    element(documentRef, "span", "", eyebrow),
    element(documentRef, "h2", "", title)
  );
  titleGroup.children[1].id = `card-${id}-title`;
  header.append(titleGroup);

  if (chipText !== undefined) {
    header.append(element(documentRef, "span", "card-chip", chipText));
  }

  const body = element(documentRef, "div", "card-body");
  article.append(header, body);
  return { article, body };
}

function appendDetail(documentRef, list, label, value) {
  const row = element(documentRef, "div", "detail-row");
  row.append(
    element(documentRef, "dt", "", label),
    element(documentRef, "dd", "", value)
  );
  list.append(row);
}

function renderJobCard(documentRef, snapshot) {
  const { article, body } = card(documentRef, "job", "Current work", "Print job", "Read only");
  const job = isRecord(snapshot.job) ? snapshot.job : undefined;
  if (job === undefined) {
    body.append(element(documentRef, "p", "empty-note", "No active job details are reported."));
    return article;
  }

  body.append(element(documentRef, "p", "job-name", safeText(job.filename, "Unnamed job")));
  const progressValue = boundedPercent(job.progressPercent);
  if (progressValue !== undefined) {
    const track = element(documentRef, "div", "progress-track");
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", "Print progress");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", progressValue.toString());
    const fill = element(documentRef, "div", "progress-fill");
    fill.style.setProperty("--progress", `${progressValue}%`);
    track.append(fill);
    body.append(track);
  }

  const progressRow = element(documentRef, "div", "job-progress-row");
  progressRow.append(element(documentRef, "strong", "", formatPercent(job.progressPercent)));
  const currentLayer = finiteNumber(job.currentLayer);
  const totalLayers = finiteNumber(job.totalLayers);
  progressRow.append(
    element(
      documentRef,
      "span",
      "",
      currentLayer !== undefined && totalLayers !== undefined
        ? `Layer ${formatDecimal(currentLayer, 0)} of ${formatDecimal(totalLayers, 0)}`
        : "Layer data unavailable"
    )
  );
  body.append(progressRow);
  return article;
}

function renderTemperaturesCard(documentRef, snapshot) {
  const { article, body } = card(documentRef, "temperatures", "Telemetry", "Temperatures");
  const readings = isRecord(snapshot.temperatures) ? snapshot.temperatures : {};
  const available = [
    ["Nozzle", readings.nozzle],
    ["Bed", readings.bed],
    ["Chamber", readings.chamber]
  ].filter(([, reading]) => isRecord(reading));

  if (available.length === 0) {
    body.append(element(documentRef, "p", "empty-note", "No temperature readings are reported."));
    return article;
  }

  const grid = element(documentRef, "div", "temperature-grid");
  for (const [label, reading] of available) {
    const tile = element(documentRef, "div", "temperature-tile");
    tile.append(
      element(documentRef, "span", "", label),
      element(documentRef, "strong", "", formatTemperature(reading.currentC)),
      element(documentRef, "small", "", `Target ${formatTemperature(reading.targetC)}`)
    );
    grid.append(tile);
  }
  body.append(grid);
  return article;
}

function renderDetailsCard(documentRef, view, snapshot) {
  const { article, body } = card(documentRef, "details", "Identity", "Printer details");
  const list = element(documentRef, "dl", "detail-list");
  appendDetail(documentRef, list, "Model", safeText(snapshot.model));
  appendDetail(documentRef, list, "Firmware", safeText(snapshot.firmware));
  appendDetail(documentRef, list, "Driver / platform", driverPlatformLabel(view.driverId));
  appendDetail(documentRef, list, "State", STATE_LABELS[snapshot.state] ?? "Unknown");
  appendDetail(documentRef, list, "Observed", formatTimestamp(snapshot.observedAt));
  body.append(list);
  return article;
}

function renderCapabilitiesCard(documentRef, capabilities) {
  const { article, body } = card(
    documentRef,
    "capabilities",
    "Detected",
    "Capabilities",
    `${capabilities.length} reported`
  );
  if (capabilities.length === 0) {
    body.append(element(documentRef, "p", "empty-note", "No capabilities are reported."));
    return article;
  }

  const list = element(documentRef, "div", "capability-list");
  list.setAttribute("aria-label", "Reported capabilities");
  for (const capability of capabilities) {
    list.append(
      element(
        documentRef,
        "span",
        "capability-chip",
        CAPABILITY_LABELS[capability] ?? capability.replaceAll("_", " ")
      )
    );
  }
  body.append(list);
  return article;
}

function renderToolheadCard(documentRef, snapshot) {
  const { article, body } = card(documentRef, "toolhead", "Coordinates", "Toolhead position");
  const position = isRecord(snapshot.toolheadPosition) ? snapshot.toolheadPosition : {};
  const grid = element(documentRef, "div", "coordinate-grid");
  for (const axis of ["x", "y", "z"]) {
    const tile = element(documentRef, "div", "coordinate-tile");
    tile.append(
      element(documentRef, "span", "", `${axis.toUpperCase()} axis`),
      element(documentRef, "strong", "", formatCoordinate(position[axis]))
    );
    grid.append(tile);
  }
  body.append(grid);
  if (!isRecord(snapshot.toolheadPosition)) {
    body.append(element(documentRef, "p", "empty-note", "Position is not reported by this source."));
  }
  return article;
}

function safeSlotColor(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : "transparent";
}

function renderCanvasCard(documentRef, view, snapshot) {
  const multiMaterial = isRecord(snapshot.multiMaterial) ? snapshot.multiMaterial : undefined;
  const slots = Array.isArray(multiMaterial?.slots) ? multiMaterial.slots.filter(isRecord) : [];
  const isSimulator = view.driverId === "simulated.centauri-v1";
  const { article, body } = card(
    documentRef,
    "canvas",
    "Material system",
    "CANVAS",
    `${slots.length} slots`
  );

  if (isSimulator) {
    body.append(
      element(documentRef, "p", "canvas-note", "Synthetic simulator fixture — not live CANVAS data")
    );
  }

  if (multiMaterial === undefined || slots.length === 0) {
    body.append(element(documentRef, "p", "empty-note", "No material slot details are reported."));
    return article;
  }

  const grid = element(documentRef, "div", "slot-grid");
  for (const slot of slots) {
    const active = typeof slot.id === "string" && slot.id === multiMaterial.activeSlotId;
    const slotCard = element(documentRef, "div", `slot-card${active ? " is-active" : ""}`);
    const swatch = element(documentRef, "div", "slot-swatch");
    swatch.setAttribute("aria-hidden", "true");
    swatch.style.backgroundColor = safeSlotColor(slot.color);
    const position = finiteNumber(slot.position);
    const label = isSimulator
      ? `Synthetic slot ${position === undefined ? "—" : formatDecimal(position, 0)}`
      : `Slot ${position === undefined ? "—" : formatDecimal(position, 0)}`;
    const state = active ? "Active" : slot.loaded === true ? "Loaded" : "Available";
    slotCard.append(
      swatch,
      element(documentRef, "strong", "", label),
      element(documentRef, "span", "", safeText(slot.material, "Material unavailable")),
      element(documentRef, "small", "", state)
    );
    if (isSimulator) {
      slotCard.append(element(documentRef, "span", "slot-chip", "Synthetic"));
    }
    grid.append(slotCard);
  }
  body.append(grid);
  return article;
}

function renderCameraCard(documentRef, view) {
  const { article, body } = card(documentRef, "camera", "Visual feed", "Camera");
  const placeholder = element(documentRef, "div", "camera-placeholder");
  placeholder.setAttribute("aria-label", "Camera unavailable");
  const content = element(documentRef, "div");
  content.append(
    element(documentRef, "div", "camera-placeholder-mark", "◉"),
    element(
      documentRef,
      "strong",
      "",
      view.driverId === "simulated.centauri-v1" ? "Unavailable in simulator" : "Camera unavailable"
    ),
    element(
      documentRef,
      "p",
      "",
      "No video is fabricated for this read-only dashboard checkpoint."
    )
  );
  placeholder.append(content);
  body.append(placeholder);
  return article;
}

function renderSnapshot(targets, view, snapshot, mode) {
  const { root, selectedPrinter, sourceStatus, sourcePlatform } = targets;
  const documentRef = root.ownerDocument;
  const retained = mode === "retained";
  const capabilities = safeCapabilities(view);

  root.setAttribute("data-presentation", retained ? "retained" : "current");
  selectedPrinter.textContent = safeText(snapshot.displayName, "Unnamed printer");
  sourceStatus.textContent = retained ? sourceStateText(view) : "Connected · Fresh";
  sourceStatus.setAttribute("data-tone", retained ? "retained" : "ready");
  sourcePlatform.textContent = driverPlatformLabel(view.driverId);

  const banner = element(documentRef, "section", "dashboard-banner");
  banner.setAttribute("aria-label", retained ? "Last-known printer snapshot" : "Current printer snapshot");
  banner.setAttribute("data-tone", retained ? "retained" : "current");
  const copy = element(documentRef, "div", "dashboard-banner-copy");
  copy.append(
    element(
      documentRef,
      "span",
      "eyebrow",
      retained ? "Last-known data · not current" : "Current printer snapshot"
    ),
    element(documentRef, "h2", "", safeText(snapshot.displayName, "Unnamed printer")),
    element(
      documentRef,
      "p",
      "",
      retained
        ? `Retained after ${view.phase === "stale" ? "freshness expired" : "disconnect"} · Observed ${formatTimestamp(snapshot.observedAt)}`
        : `${safeText(snapshot.model)} · Observed ${formatTimestamp(snapshot.observedAt)}`
    )
  );
  const stats = element(documentRef, "div", "banner-stats");
  stats.append(
    element(documentRef, "span", "card-chip is-positive", STATE_LABELS[snapshot.state] ?? "Unknown"),
    element(documentRef, "span", "card-chip", retained ? "Last known" : "Read only")
  );
  banner.append(copy, stats);

  const grid = element(documentRef, "div", "card-grid");
  if (capabilities.includes("job_status")) grid.append(renderJobCard(documentRef, snapshot));
  if (capabilities.includes("temperature")) grid.append(renderTemperaturesCard(documentRef, snapshot));
  grid.append(
    renderDetailsCard(documentRef, view, snapshot),
    renderCapabilitiesCard(documentRef, capabilities),
    renderToolheadCard(documentRef, snapshot)
  );
  if (capabilities.includes("multi_material")) {
    grid.append(renderCanvasCard(documentRef, view, snapshot));
  }
  if (capabilities.includes("camera")) {
    grid.append(renderCameraCard(documentRef, view));
  }

  root.append(banner, grid);
}

function stateContent(kind, view) {
  switch (kind) {
    case "loading":
      return {
        tone: "waiting",
        mark: "•••",
        title: "Loading printer dashboard",
        detail: "Requesting a protocol-neutral view from the local API."
      };
    case "empty":
      return {
        tone: "waiting",
        mark: "○",
        title: "No printer sources",
        detail: "The local API returned an empty printer list. No data has been fabricated."
      };
    case "error":
      return {
        tone: "error",
        mark: "!",
        title: "Dashboard data unavailable",
        detail: "The local dashboard API could not be loaded. Check the local service and try again."
      };
    case "waiting":
      return {
        tone: "waiting",
        mark: "…",
        title: "Waiting for a complete snapshot",
        detail: "The source is connected but has not produced all required normalized data."
      };
    case "disconnected":
      return {
        tone: "retained",
        mark: "—",
        title: "Source disconnected",
        detail: "No current or retained printer snapshot is available."
      };
    case "stale":
      return {
        tone: "retained",
        mark: "—",
        title: "Source data is stale",
        detail: "Freshness expired and no retained snapshot is available to display."
      };
    case "invalid":
      return {
        tone: "error",
        mark: "!",
        title: "Source view is invalid",
        detail: ERROR_LABELS[view?.errorCategory] ?? "The source failed closed without exposing raw details."
      };
    default:
      return {
        tone: "error",
        mark: "!",
        title: "Unsupported source state",
        detail: "The dashboard did not receive a safe snapshot presentation."
      };
  }
}

function renderState(targets, kind, view) {
  const { root, selectedPrinter, sourceStatus, sourcePlatform } = targets;
  const documentRef = root.ownerDocument;
  const content = stateContent(kind, view);

  root.setAttribute("data-presentation", kind);
  selectedPrinter.textContent = kind === "error"
    ? "Source unavailable"
    : kind === "empty"
      ? "No printer sources"
      : safeText(view?.displayName, "No current printer");
  sourceStatus.textContent = {
    loading: "Loading",
    empty: "No sources",
    error: "API error"
  }[kind] ?? sourceStateText(view);
  sourceStatus.setAttribute("data-tone", content.tone);
  sourcePlatform.textContent = isRecord(view)
    ? driverPlatformLabel(view.driverId)
    : kind === "loading"
      ? "Simulator"
      : "No source";

  const panel = element(documentRef, "section", "state-panel");
  panel.setAttribute("data-state", kind);
  panel.setAttribute("data-tone", content.tone);
  panel.setAttribute("role", content.tone === "error" ? "alert" : "status");
  const inner = element(documentRef, "div", "state-panel-inner");
  inner.append(
    element(documentRef, "div", "state-mark", content.mark),
    element(documentRef, "h2", "", content.title),
    element(documentRef, "p", "", content.detail)
  );

  if (kind === "loading") {
    const lines = element(documentRef, "div", "loading-lines");
    lines.setAttribute("aria-hidden", "true");
    lines.append(
      element(documentRef, "span", "loading-line"),
      element(documentRef, "span", "loading-line")
    );
    inner.append(lines);
  }

  panel.append(inner);
  root.append(panel);
}

function resolveView(view) {
  if (!isRecord(view)) return { kind: "invalid", view: undefined };

  if (
    view.phase === "ready" &&
    view.connectionState === "connected" &&
    view.freshnessState === "fresh" &&
    view.summarySource === "current" &&
    isRecord(view.currentSnapshot)
  ) {
    return { kind: "snapshot", mode: "current", view, snapshot: view.currentSnapshot };
  }

  const retainedReason = view.retainedSnapshot?.retentionReason;
  if (
    (view.phase === "stale" || view.phase === "disconnected") &&
    retainedReason === view.phase &&
    isRecord(view.retainedSnapshot?.snapshot)
  ) {
    return {
      kind: "snapshot",
      mode: "retained",
      view,
      snapshot: view.retainedSnapshot.snapshot
    };
  }

  if (["waiting", "stale", "disconnected", "invalid"].includes(view.phase)) {
    return { kind: view.phase, view };
  }

  return { kind: "invalid", view };
}

export function renderDashboard(targets, presentation) {
  const { root } = targets;
  root.replaceChildren();
  root.setAttribute("aria-busy", presentation?.kind === "loading" ? "true" : "false");

  if (presentation?.kind === "loading" || presentation?.kind === "empty" || presentation?.kind === "error") {
    renderState(targets, presentation.kind);
    return;
  }

  const resolved = resolveView(presentation?.view);
  if (resolved.kind === "snapshot") {
    renderSnapshot(targets, resolved.view, resolved.snapshot, resolved.mode);
    return;
  }
  renderState(targets, resolved.kind, resolved.view);
}

export async function loadDashboardSource(fetcher = globalThis.fetch) {
  try {
    const response = await fetcher("/api/v1/printers", {
      headers: { accept: "application/json" }
    });
    if (!response.ok) return { kind: "error" };
    const body = await response.json();
    if (!isRecord(body) || !Array.isArray(body.printers) || body.printers.length === 0) {
      return { kind: "empty" };
    }
    return { kind: "view", view: body.printers[0] };
  } catch {
    return { kind: "error" };
  }
}
