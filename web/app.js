const root = document.querySelector("#printer");

const temperature = (label, reading) => reading
  ? `<div class="metric"><span class="muted">${label}</span><strong>${reading.currentC.toFixed(1)}°C</strong><span class="muted">Target ${reading.targetC}°C</span></div>`
  : "";

const response = await fetch("/api/v1/printers");
if (!response.ok) throw new Error(`Printer API returned ${response.status}`);
const { printers } = await response.json();
const printer = printers[0];
const job = printer.job;
const canvas = printer.multiMaterial;

root.innerHTML = `
  <div class="row"><div><h2>${printer.displayName}</h2><span class="muted">${printer.model} · ${printer.firmware}</span></div><span class="badge">${printer.state.toUpperCase()}</span></div>
  <div class="grid">${temperature("Nozzle", printer.temperatures.nozzle)}${temperature("Bed", printer.temperatures.bed)}${temperature("Chamber", printer.temperatures.chamber)}</div>
  ${job ? `<h3>${job.filename}</h3><progress max="100" value="${job.progressPercent}"></progress><div class="row"><span>${job.progressPercent}% complete</span><span class="muted">Layer ${job.currentLayer} / ${job.totalLayers}</span></div>` : ""}
  ${canvas ? `<h3>CANVAS</h3><div class="slots">${canvas.slots.map(slot => `<div class="slot"><div class="swatch" style="background:${slot.color ?? "transparent"}"></div><strong>Slot ${slot.position}</strong><div class="muted">${slot.material ?? "Unknown"}</div><small>${slot.id === canvas.activeSlotId ? "Active" : slot.loaded ? "Loaded" : "Available"}</small></div>`).join("")}</div>` : ""}
`;

