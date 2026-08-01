import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { DashboardSourceView } from "../shared/dashboard-source.js";
import { AtomicConfigurationStore } from "../server/configuration-store.js";
import { GooBuddyRuntime } from "../server/runtime.js";
import type {
  SdcpWebSocketTransport,
  SdcpWebSocketTransportView
} from "../server/sdcp-websocket-transport.js";
import {
  resolveAuthorizedSdcpActivationForTransport,
  type AuthorizedSdcpActivation
} from "../server/source-authorization.js";

const WAITING_VIEW: DashboardSourceView = {
  localPrinterId: "centauri-carbon-1",
  driverId: "elegoo.sdcp-v3",
  phase: "waiting",
  connectionState: "connected",
  freshnessState: "waiting",
  capabilities: []
};

class FakeTransport implements SdcpWebSocketTransport {
  readonly kind = "sdcp-websocket-transport" as const;
  startCount = 0;
  stopCount = 0;
  dashboardSourceView: DashboardSourceView = WAITING_VIEW;

  start(): void {
    this.startCount += 1;
  }

  async stop(): Promise<void> {
    this.stopCount += 1;
  }

  view(): SdcpWebSocketTransportView {
    return {
      phase: this.startCount === 0 ? "disconnected" : "waiting",
      connectionState: this.startCount === 0 ? "disconnected" : "connected",
      reconnectAttempt: 0,
      dashboardSourceView: structuredClone(this.dashboardSourceView)
    };
  }
}

interface RuntimeFixture {
  directory: string;
  store: AtomicConfigurationStore;
  transports: FakeTransport[];
  endpoints: string[];
  now: { value: number };
  create(): Promise<GooBuddyRuntime>;
}

async function fixture(): Promise<RuntimeFixture> {
  const directory = await mkdtemp(join(tmpdir(), "goo-buddy-runtime-test-"));
  const transports: FakeTransport[] = [];
  const endpoints: string[] = [];
  const now = { value: Date.parse("2046-02-03T04:05:06.000Z") };
  let confirmationSequence = 0;
  const result: RuntimeFixture = {
    directory,
    store: new AtomicConfigurationStore(directory),
    transports,
    endpoints,
    now,
    async create() {
      return GooBuddyRuntime.create({
        store: new AtomicConfigurationStore(directory),
        clock: () => now.value,
        confirmationIdFactory: () => {
          confirmationSequence += 1;
          return `synthetic-runtime-confirmation-${confirmationSequence.toString().padStart(4, "0")}`;
        },
        transportFactory: (activation: AuthorizedSdcpActivation) => {
          endpoints.push(resolveAuthorizedSdcpActivationForTransport(activation).endpoint);
          const transport = new FakeTransport();
          transports.push(transport);
          return transport;
        }
      });
    }
  };
  return result;
}

async function configureEnabled(runtime: GooBuddyRuntime, now: { value: number }): Promise<void> {
  assert.equal((await runtime.saveDraft("Synthetic Carbon", "192.168.88.42")).accepted, true);
  const preview = await runtime.beginConfirmation();
  assert.equal(preview.accepted, true);
  assert.equal(preview.setup.pendingConfirmation?.exactEndpoint.ipv4Address, "192.168.88.42");
  now.value += 1_000;
  assert.equal((await runtime.confirmPending()).accepted, true);
  assert.equal((await runtime.enable()).accepted, true);
}

test("defaults to simulator and requires draft, exact confirmation, enable, and explicit live start", async () => {
  const testFixture = await fixture();
  let runtime: GooBuddyRuntime | undefined;
  try {
    runtime = await testFixture.create();
    assert.equal(runtime.setupView().sourceMode, "simulator");
    assert.equal(runtime.setupView().authorization.phase, "absent");
    assert.equal((await runtime.printerViews())[0]?.driverId, "simulated.centauri-v1");

    await configureEnabled(runtime, testFixture.now);
    assert.equal(runtime.setupView().authorization.phase, "enabled");
    assert.equal(runtime.setupView().sourceMode, "simulator");
    assert.equal(testFixture.transports.length, 0);
    assert.equal(runtime.setupView().pendingConfirmation, undefined);
    assert.doesNotMatch(JSON.stringify(runtime.setupView()), /192\.168\.88\.42|3030|websocket|sha256/u);

    const started = await runtime.selectMode("authorized_printer");
    assert.equal(started.accepted, true);
    assert.equal(testFixture.endpoints[0], "ws://192.168.88.42:3030/websocket");
    assert.equal(testFixture.transports[0]?.startCount, 1);
    assert.equal((await runtime.printerViews())[0]?.driverId, "elegoo.sdcp-v3");

    assert.equal((await runtime.selectMode("simulator")).accepted, true);
    assert.equal(testFixture.transports[0]?.stopCount, 1);
    assert.equal((await runtime.printerViews())[0]?.driverId, "simulated.centauri-v1");
  } finally {
    await runtime?.shutdown();
    await rm(testFixture.directory, { recursive: true, force: true });
  }
});

test("persists exact boot evidence, reconnects after restart, and revocation stops live transport", async () => {
  const testFixture = await fixture();
  let first: GooBuddyRuntime | undefined;
  let second: GooBuddyRuntime | undefined;
  try {
    first = await testFixture.create();
    await configureEnabled(first, testFixture.now);
    assert.equal((await first.selectMode("authorized_printer")).accepted, true);
    assert.equal(testFixture.transports[0]?.startCount, 1);
    await first.shutdown();
    first = undefined;
    assert.equal(testFixture.transports[0]?.stopCount, 1);

    second = await testFixture.create();
    assert.equal(second.setupView().sourceMode, "authorized_printer");
    assert.equal(testFixture.transports[1]?.startCount, 1);
    const revoked = await second.revoke();
    assert.equal(revoked.accepted, true);
    assert.equal(revoked.setup.authorization.phase, "revoked");
    assert.equal(revoked.setup.sourceMode, "simulator");
    assert.equal(testFixture.transports[1]?.stopCount, 1);
  } finally {
    await first?.shutdown();
    await second?.shutdown();
    await rm(testFixture.directory, { recursive: true, force: true });
  }
});

test("fails closed on durable evidence mismatch and never constructs a transport", async () => {
  const testFixture = await fixture();
  let runtime: GooBuddyRuntime | undefined;
  let restarted: GooBuddyRuntime | undefined;
  try {
    runtime = await testFixture.create();
    await configureEnabled(runtime, testFixture.now);
    await runtime.selectMode("authorized_printer");
    await runtime.shutdown();
    runtime = undefined;

    const store = new AtomicConfigurationStore(testFixture.directory);
    const loaded = await store.load();
    assert.ok(loaded.configuration.durableEvidence !== undefined);
    await store.save({
      ...loaded.configuration,
      sourceMode: "authorized_printer",
      durableEvidence: {
        ...loaded.configuration.durableEvidence,
        configurationRevision: 999
      }
    });
    const transportsBeforeRestart = testFixture.transports.length;
    restarted = await testFixture.create();
    assert.equal(restarted.setupView().sourceMode, "simulator");
    assert.equal(testFixture.transports.length, transportsBeforeRestart);
  } finally {
    await runtime?.shutdown();
    await restarted?.shutdown();
    await rm(testFixture.directory, { recursive: true, force: true });
  }
});

test("projects live waiting, stale, disconnected, and invalid views without reinterpretation", async () => {
  const testFixture = await fixture();
  let runtime: GooBuddyRuntime | undefined;
  try {
    runtime = await testFixture.create();
    await configureEnabled(runtime, testFixture.now);
    await runtime.selectMode("authorized_printer");
    const transport = testFixture.transports[0] as FakeTransport;
    const states: DashboardSourceView[] = [
      WAITING_VIEW,
      {
        ...WAITING_VIEW,
        phase: "stale",
        freshnessState: "stale",
        summarySource: "retained",
        retainedSnapshot: {
          retentionReason: "stale",
          snapshot: {
            id: "centauri-carbon-1",
            driverId: "elegoo.sdcp-v3",
            displayName: "Synthetic retained",
            model: "Synthetic Carbon",
            firmware: "SYNTHETIC",
            state: "idle",
            observedAt: "2046-02-03T04:05:06.000Z",
            capabilities: [],
            temperatures: {}
          }
        }
      },
      { ...WAITING_VIEW, phase: "disconnected", connectionState: "disconnected", freshnessState: "unavailable" },
      { ...WAITING_VIEW, phase: "invalid", freshnessState: "invalid", errorCategory: "normalization" }
    ];
    for (const view of states) {
      transport.dashboardSourceView = view;
      assert.deepEqual((await runtime.printerViews())[0], view);
    }
  } finally {
    await runtime?.shutdown();
    await rm(testFixture.directory, { recursive: true, force: true });
  }
});

test("rejects unauthorized live selection and invalid address drafts without endpoint leakage", async () => {
  const testFixture = await fixture();
  let runtime: GooBuddyRuntime | undefined;
  try {
    runtime = await testFixture.create();
    const live = await runtime.selectMode("authorized_printer");
    assert.deepEqual({ accepted: live.accepted, reason: live.accepted ? undefined : live.reason }, {
      accepted: false,
      reason: "source_not_boot_eligible"
    });
    const invalid = await runtime.saveDraft("Synthetic Carbon", "8.8.8.8");
    assert.equal(invalid.accepted, false);
    assert.equal(invalid.accepted ? undefined : invalid.reason, "public_address_forbidden");
    assert.doesNotMatch(JSON.stringify(invalid), /8\.8\.8\.8|ws:\/\//u);
    assert.equal(testFixture.transports.length, 0);
  } finally {
    await runtime?.shutdown();
    await rm(testFixture.directory, { recursive: true, force: true });
  }
});

test("rolls back a failed activation and requires explicit restart after backup recovery", async () => {
  const directory = await mkdtemp(join(tmpdir(), "goo-buddy-runtime-failclosed-test-"));
  let now = Date.parse("2049-01-02T03:04:05.000Z");
  const store = new AtomicConfigurationStore(directory);
  let runtime: GooBuddyRuntime | undefined;
  let recovered: GooBuddyRuntime | undefined;
  try {
    runtime = await GooBuddyRuntime.create({
      store,
      clock: () => now,
      confirmationIdFactory: () => "synthetic-failclosed-confirmation-0001",
      transportFactory: () => { throw new Error("synthetic activation failure"); }
    });
    await configureEnabled(runtime, { get value() { return now; }, set value(value) { now = value; } });
    const failed = await runtime.selectMode("authorized_printer");
    assert.equal(failed.accepted, false);
    assert.equal(failed.accepted ? undefined : failed.reason, "transport_activation_failed");
    assert.equal(runtime.setupView().sourceMode, "simulator");
    await runtime.shutdown();
    runtime = undefined;

    const persisted = await new AtomicConfigurationStore(directory).load();
    await new AtomicConfigurationStore(directory).save({
      ...persisted.configuration,
      sourceMode: "authorized_printer"
    });
    await new AtomicConfigurationStore(directory).save({
      ...persisted.configuration,
      sourceMode: "authorized_printer"
    });
    await writeFile(join(directory, "configuration.json"), "corrupt", { mode: 0o600 });
    let constructionCount = 0;
    recovered = await GooBuddyRuntime.create({
      store: new AtomicConfigurationStore(directory),
      transportFactory: () => {
        constructionCount += 1;
        return new FakeTransport();
      }
    });
    assert.equal(recovered.setupView().storageState, "backup_recovered");
    assert.equal(recovered.setupView().sourceMode, "simulator");
    assert.equal(constructionCount, 0);
  } finally {
    await runtime?.shutdown();
    await recovered?.shutdown();
    await rm(directory, { recursive: true, force: true });
  }
});
