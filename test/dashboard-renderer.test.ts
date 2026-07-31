import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

class FakeStyle {
  backgroundColor = "";
  readonly properties = new Map<string, string>();

  setProperty(name: string, value: string): void {
    this.properties.set(name, value);
  }
}

class FakeElement {
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  readonly ownerDocument: FakeDocument;
  readonly style = new FakeStyle();
  readonly tagName: string;
  className = "";
  hidden = false;
  id = "";
  #text = "";

  constructor(ownerDocument: FakeDocument, tagName: string) {
    this.ownerDocument = ownerDocument;
    this.tagName = tagName.toUpperCase();
  }

  get textContent(): string {
    return this.#text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    this.#text = String(value);
    this.children.splice(0);
  }

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes: FakeElement[]): void {
    this.#text = "";
    this.children.splice(0, this.children.length, ...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
}

class FakeDocument {
  createElement(tagName: string): FakeElement {
    return new FakeElement(this, tagName);
  }
}

interface RendererTargets {
  root: FakeElement;
  selectedPrinter: FakeElement;
  sourceStatus: FakeElement;
  sourcePlatform: FakeElement;
}

interface DashboardModule {
  loadDashboardSource: (
    fetcher: (url: string, options: unknown) => Promise<{ ok: boolean; json(): Promise<unknown> }>
  ) => Promise<{ kind: string; view?: unknown }>;
  renderDashboard: (targets: RendererTargets, presentation: unknown) => void;
}

const dashboardModuleUrl = pathToFileURL(resolve("web/dashboard.js")).href;
const dashboard = await import(dashboardModuleUrl) as DashboardModule;

function targets(): RendererTargets {
  const documentRef = new FakeDocument();
  return {
    root: documentRef.createElement("section"),
    selectedPrinter: documentRef.createElement("strong"),
    sourceStatus: documentRef.createElement("span"),
    sourcePlatform: documentRef.createElement("span")
  };
}

function findAll(root: FakeElement, predicate: (node: FakeElement) => boolean): FakeElement[] {
  const matches = predicate(root) ? [root] : [];
  for (const child of root.children) matches.push(...findAll(child, predicate));
  return matches;
}

function cardNames(root: FakeElement): string[] {
  return findAll(root, (node) => node.getAttribute("data-card") !== null)
    .map((node) => node.getAttribute("data-card"))
    .filter((name): name is string => name !== null);
}

function syntheticSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "synthetic-stage5-printer",
    driverId: "simulated.centauri-v1",
    displayName: "Synthetic Stage 5 Printer",
    model: "Synthetic Dashboard Model",
    firmware: "SYNTHETIC-STAGE5-1",
    state: "printing",
    observedAt: "2039-05-06T07:08:09.000Z",
    capabilities: ["temperature", "job_status", "camera", "multi_material"],
    temperatures: {
      nozzle: { currentC: 219.75, targetC: 220 },
      bed: { currentC: 60, targetC: 60 }
    },
    toolheadPosition: { x: 12.345, y: 67.89, z: 0.2 },
    job: {
      filename: "synthetic-stage5-job.gcode",
      progressPercent: 42.25,
      currentLayer: 84,
      totalLayers: 200,
      elapsedSeconds: 999,
      remainingSeconds: 888
    },
    multiMaterial: {
      system: "canvas",
      activeSlotId: "synthetic-slot-1",
      slots: [
        {
          id: "synthetic-slot-1",
          position: 1,
          color: "#61e6a8",
          material: "PLA",
          loaded: true
        },
        {
          id: "synthetic-slot-2",
          position: 2,
          color: "#65d9f2",
          material: "PETG",
          loaded: false
        }
      ]
    },
    ...overrides
  };
}

function readyView(
  snapshot = syntheticSnapshot(),
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    localPrinterId: "synthetic-stage5-printer",
    driverId: "simulated.centauri-v1",
    phase: "ready",
    connectionState: "connected",
    freshnessState: "fresh",
    displayName: snapshot.displayName,
    model: snapshot.model,
    firmware: snapshot.firmware,
    capabilities: snapshot.capabilities,
    lastObservationAt: snapshot.observedAt,
    summarySource: "current",
    currentSnapshot: snapshot,
    ...overrides
  };
}

test("renders a dense ready dashboard from currentSnapshot only", () => {
  const viewTargets = targets();
  dashboard.renderDashboard(viewTargets, { kind: "view", view: readyView() });

  assert.equal(viewTargets.root.getAttribute("data-presentation"), "current");
  assert.equal(viewTargets.root.getAttribute("aria-busy"), "false");
  assert.equal(viewTargets.selectedPrinter.textContent, "Synthetic Stage 5 Printer");
  assert.equal(viewTargets.sourceStatus.textContent, "Connected · Fresh");
  assert.equal(viewTargets.sourcePlatform.textContent, "Simulator Centauri v1");
  assert.deepEqual(cardNames(viewTargets.root), [
    "job",
    "temperatures",
    "details",
    "capabilities",
    "toolhead",
    "canvas",
    "camera"
  ]);
  assert.match(viewTargets.root.textContent, /42\.3%/);
  assert.match(viewTargets.root.textContent, /Layer 84 of 200/);
  assert.match(viewTargets.root.textContent, /219\.8 °C/);
  assert.match(viewTargets.root.textContent, /Synthetic simulator fixture/);
  assert.match(viewTargets.root.textContent, /Synthetic slot 1/);
  assert.match(viewTargets.root.textContent, /Unavailable in simulator/);
  assert.doesNotMatch(viewTargets.root.textContent, /elapsed|remaining|999|888/i);
  const progress = findAll(viewTargets.root, (node) => node.getAttribute("role") === "progressbar");
  assert.equal(progress.length, 1);
  assert.equal(progress[0]?.getAttribute("aria-label"), "Print progress");
});

test("renders loading and waiting presentations deliberately", () => {
  const loadingTargets = targets();
  dashboard.renderDashboard(loadingTargets, { kind: "loading" });
  assert.equal(loadingTargets.root.getAttribute("aria-busy"), "true");
  assert.match(loadingTargets.root.textContent, /Loading printer dashboard/);
  assert.equal(loadingTargets.sourcePlatform.textContent, "Simulator");

  const waitingTargets = targets();
  dashboard.renderDashboard(waitingTargets, {
    kind: "view",
    view: {
      driverId: "elegoo.sdcp-v3",
      phase: "waiting",
      connectionState: "connected",
      freshnessState: "waiting",
      capabilities: []
    }
  });
  assert.equal(waitingTargets.root.getAttribute("data-presentation"), "waiting");
  assert.match(waitingTargets.root.textContent, /Waiting for a complete snapshot/);
  assert.deepEqual(cardNames(waitingTargets.root), []);
});

test("renders stale retained data only as clearly labeled last-known data", () => {
  const retained = syntheticSnapshot({ displayName: "Synthetic Retained Printer" });
  const viewTargets = targets();
  dashboard.renderDashboard(viewTargets, {
    kind: "view",
    view: {
      driverId: "elegoo.sdcp-v3",
      phase: "stale",
      connectionState: "connected",
      freshnessState: "stale",
      displayName: "Synthetic Retained Printer",
      capabilities: ["job_status"],
      summarySource: "retained",
      currentSnapshot: syntheticSnapshot({ displayName: "MUST NOT RENDER AS CURRENT" }),
      retainedSnapshot: { retentionReason: "stale", snapshot: retained }
    }
  });

  assert.equal(viewTargets.root.getAttribute("data-presentation"), "retained");
  assert.equal(viewTargets.sourceStatus.textContent, "Connected · Stale");
  assert.match(viewTargets.root.textContent, /Last-known data · not current/);
  assert.match(viewTargets.root.textContent, /Synthetic Retained Printer/);
  assert.doesNotMatch(viewTargets.root.textContent, /MUST NOT RENDER AS CURRENT/);

  const disconnectedTargets = targets();
  dashboard.renderDashboard(disconnectedTargets, {
    kind: "view",
    view: {
      driverId: "elegoo.sdcp-v3",
      phase: "disconnected",
      connectionState: "disconnected",
      freshnessState: "unavailable",
      capabilities: ["job_status"],
      summarySource: "retained",
      retainedSnapshot: { retentionReason: "disconnected", snapshot: retained }
    }
  });
  assert.equal(disconnectedTargets.root.getAttribute("data-presentation"), "retained");
  assert.match(disconnectedTargets.root.textContent, /Last-known data · not current/);
  assert.match(disconnectedTargets.root.textContent, /disconnect/);
});

test("renders disconnected and invalid source states without snapshot cards", () => {
  const disconnectedTargets = targets();
  dashboard.renderDashboard(disconnectedTargets, {
    kind: "view",
    view: {
      driverId: "elegoo.sdcp-v3",
      phase: "disconnected",
      connectionState: "disconnected",
      freshnessState: "unavailable",
      capabilities: []
    }
  });
  assert.match(disconnectedTargets.root.textContent, /Source disconnected/);
  assert.deepEqual(cardNames(disconnectedTargets.root), []);

  const invalidTargets = targets();
  dashboard.renderDashboard(invalidTargets, {
    kind: "view",
    view: {
      driverId: "elegoo.sdcp-v3",
      phase: "invalid",
      connectionState: "connected",
      freshnessState: "invalid",
      capabilities: [],
      errorCategory: "identity"
    }
  });
  assert.match(invalidTargets.root.textContent, /Source view is invalid/);
  assert.match(invalidTargets.root.textContent, /identity is incomplete/);
  assert.equal(
    findAll(invalidTargets.root, (node) => node.getAttribute("role") === "alert").length,
    1
  );
});

test("loads empty and fetch-failure presentations without production state switches", async () => {
  const empty = await dashboard.loadDashboardSource(async () => ({
    ok: true,
    async json(): Promise<unknown> {
      return { printers: [] };
    }
  }));
  assert.deepEqual(empty, { kind: "empty" });

  const failure = await dashboard.loadDashboardSource(async () => {
    throw new Error("Synthetic fetch failure");
  });
  assert.deepEqual(failure, { kind: "error" });

  const emptyTargets = targets();
  dashboard.renderDashboard(emptyTargets, empty);
  assert.match(emptyTargets.root.textContent, /No printer sources/);

  const failureTargets = targets();
  dashboard.renderDashboard(failureTargets, failure);
  assert.match(failureTargets.root.textContent, /Dashboard data unavailable/);
});

test("gates cards by capabilities and formats missing optional fields defensively", () => {
  const sparseSnapshot = syntheticSnapshot({
    capabilities: [],
    temperatures: {},
    toolheadPosition: undefined,
    job: undefined,
    multiMaterial: undefined,
    firmware: ""
  });
  const viewTargets = targets();
  dashboard.renderDashboard(viewTargets, { kind: "view", view: readyView(sparseSnapshot) });

  assert.deepEqual(cardNames(viewTargets.root), ["details", "capabilities", "toolhead"]);
  assert.match(viewTargets.root.textContent, /FirmwareUnavailable/);
  assert.match(viewTargets.root.textContent, /Position is not reported/);
  assert.doesNotMatch(viewTargets.root.textContent, /CANVAS|Camera|Print job|Temperatures/);
});

test("derives human-readable driver platform labels without model-based Moonraker inference", () => {
  const ccSnapshot = syntheticSnapshot({
    driverId: "moonraker",
    model: "Centauri Carbon",
    firmware: "SYNTHETIC-OpenCentauri"
  });
  const ccTargets = targets();
  dashboard.renderDashboard(ccTargets, {
    kind: "view",
    view: readyView(ccSnapshot, { driverId: "elegoo.sdcp-v3" })
  });

  assert.equal(ccTargets.sourcePlatform.textContent, "Elegoo SDCP v3");
  assert.match(ccTargets.root.textContent, /Driver \/ platformElegoo SDCP v3/);
  assert.doesNotMatch(ccTargets.root.textContent, /Moonraker/);

  const moonrakerTargets = targets();
  dashboard.renderDashboard(moonrakerTargets, {
    kind: "view",
    view: readyView(syntheticSnapshot({ model: "Synthetic Moonraker-capable Printer" }), {
      driverId: "moonraker"
    })
  });

  assert.equal(moonrakerTargets.sourcePlatform.textContent, "Moonraker");
  assert.match(moonrakerTargets.root.textContent, /Driver \/ platformMoonraker/);
});

test("renders hostile synthetic API strings as text without creating markup", () => {
  const hostile = '<img src=x onerror="MUST_NOT_RUN"><script>MUST_NOT_RUN</script>';
  const snapshot = syntheticSnapshot({
    displayName: hostile,
    firmware: hostile,
    job: {
      filename: hostile,
      progressPercent: 1
    },
    multiMaterial: {
      system: "canvas",
      slots: [{ id: hostile, position: 1, material: hostile, loaded: false }]
    }
  });
  const viewTargets = targets();
  dashboard.renderDashboard(viewTargets, { kind: "view", view: readyView(snapshot) });

  assert.match(viewTargets.root.textContent, /<img src=x onerror=/);
  assert.equal(findAll(viewTargets.root, (node) => node.tagName === "IMG").length, 0);
  assert.equal(findAll(viewTargets.root, (node) => node.tagName === "SCRIPT").length, 0);
});
