const root = document.querySelector("#printer");

function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function sourceStateText(view) {
  const connection = view.connectionState === "connected" ? "Connected" : "Disconnected";
  const freshness = {
    unavailable: "Unavailable",
    waiting: "Waiting",
    fresh: "Fresh",
    stale: "Stale",
    invalid: "Invalid"
  }[view.freshnessState] ?? "Unknown";
  return `${connection} · ${freshness}`;
}

function appendTemperature(grid, label, reading) {
  if (!reading) return;
  const metric = element("div", "metric");
  metric.append(
    element("span", "muted", label),
    element("strong", "", `${reading.currentC.toFixed(1)}°C`),
    element("span", "muted", `Target ${reading.targetC}°C`)
  );
  grid.append(metric);
}

function appendJob(card, job) {
  if (!job) return;
  card.append(element("h3", "", job.filename));

  const progress = element("progress");
  progress.max = 100;
  progress.value = job.progressPercent;
  progress.textContent = `${job.progressPercent}%`;
  card.append(progress);

  const row = element("div", "row");
  row.append(element("span", "", `${job.progressPercent}% complete`));
  if (job.currentLayer !== undefined && job.totalLayers !== undefined) {
    row.append(element("span", "muted", `Layer ${job.currentLayer} / ${job.totalLayers}`));
  }
  card.append(row);
}

function appendCanvas(card, canvas) {
  if (!canvas) return;
  card.append(element("h3", "", "CANVAS"));
  const slots = element("div", "slots");
  for (const slot of canvas.slots) {
    const slotCard = element("div", "slot");
    const swatch = element("div", "swatch");
    swatch.style.backgroundColor = slot.color ?? "transparent";
    const state = slot.id === canvas.activeSlotId
      ? "Active"
      : slot.loaded
        ? "Loaded"
        : "Available";
    slotCard.append(
      swatch,
      element("strong", "", `Slot ${slot.position}`),
      element("div", "muted", slot.material ?? "Unknown"),
      element("small", "", state)
    );
    slots.append(slotCard);
  }
  card.append(slots);
}

function renderUnavailable(view) {
  root.replaceChildren();
  const row = element("div", "row");
  row.append(
    element("h2", "", "Printer data unavailable"),
    element("span", "badge", sourceStateText(view))
  );
  root.append(row);

  if (view.retainedSnapshot !== undefined) {
    root.append(
      element("p", "muted", "A previous snapshot is retained but is not displayed as current data.")
    );
  }
  if (view.errorCategory !== undefined) {
    root.append(element("p", "muted", `Source status: ${view.errorCategory}`));
  }
}

function renderReady(view) {
  const printer = view.currentSnapshot;
  root.replaceChildren();

  const heading = element("div");
  heading.append(
    element("h2", "", printer.displayName),
    element("span", "muted", `${printer.model} · ${printer.firmware}`)
  );
  const state = element("div");
  state.append(
    element("span", "badge", sourceStateText(view)),
    element("span", "badge", printer.state.toUpperCase())
  );
  const row = element("div", "row");
  row.append(heading, state);
  root.append(row);

  const grid = element("div", "grid");
  appendTemperature(grid, "Nozzle", printer.temperatures.nozzle);
  appendTemperature(grid, "Bed", printer.temperatures.bed);
  appendTemperature(grid, "Chamber", printer.temperatures.chamber);
  root.append(grid);
  appendJob(root, printer.job);
  appendCanvas(root, printer.multiMaterial);
}

const response = await fetch("/api/v1/printers");
if (!response.ok) throw new Error(`Printer API returned ${response.status}`);
const { printers } = await response.json();
const view = printers[0];

if (
  view?.phase === "ready" &&
  view.connectionState === "connected" &&
  view.freshnessState === "fresh" &&
  view.summarySource === "current" &&
  view.currentSnapshot !== undefined
) {
  renderReady(view);
} else {
  renderUnavailable(view ?? {
    connectionState: "disconnected",
    freshnessState: "unavailable"
  });
}
