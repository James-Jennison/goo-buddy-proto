import assert from "node:assert/strict";
import test from "node:test";
import * as dashboardSourceModule from "../server/dashboard-source.js";
import {
  createSdcpDashboardSource,
  createSimulatorDashboardSource,
  disconnectSdcpDashboardSource,
  evaluateSdcpDashboardFreshness,
  getDashboardSourceView,
  observeSdcpDashboardSource
} from "../server/dashboard-source.js";
import type { DashboardSource } from "../shared/dashboard-source.js";

const BASE_TIME_MS = Date.parse("2038-04-05T00:00:00.000Z");
const LOCAL_PRINTER_ID = "synthetic-local-stage3-printer";
const SESSION_ALPHA = "synthetic-stage3-session-alpha";
const SESSION_BETA = "synthetic-stage3-session-beta";

function at(offsetMs: number): string {
  return new Date(BASE_TIME_MS + offsetMs).toISOString();
}

function syntheticStatus(overrides: Record<string, unknown> = {}): unknown {
  return {
    CurrentStatus: 1,
    CurrenCoord: "12.5,24.5,36.5",
    PrintInfo: {
      Status: 1,
      CurrentTicks: 3,
      TotalTicks: 8,
      Filename: "synthetic-stage3-job.gcode",
      ErrorNumber: 0
    },
    ...overrides
  };
}

function syntheticAttributes(overrides: Record<string, unknown> = {}): unknown {
  return {
    Name: "Synthetic Stage 3 Printer",
    MachineName: "Synthetic Dashboard Model",
    FirmwareVersion: "SYNTHETIC-STAGE3-1",
    Capabilities: ["TEMPERATURE", "JOB_STATUS", "CANVAS"],
    ...overrides
  };
}

function createSdcpSource(staleAfterMs = 1_000): DashboardSource {
  return createSdcpDashboardSource({ localPrinterId: LOCAL_PRINTER_ID, staleAfterMs });
}

function start(source: DashboardSource, sessionId = SESSION_ALPHA, offsetMs = 0): DashboardSource {
  const transition = observeSdcpDashboardSource(source, {
    type: "session_started",
    sessionId,
    observedAt: at(offsetMs)
  });
  assert.equal(transition.disposition, "accepted");
  return transition.source;
}

function readySource(sessionId = SESSION_ALPHA): DashboardSource {
  let source = start(createSdcpSource(), sessionId);
  source = observeSdcpDashboardSource(source, {
    type: "status_observed",
    sessionId,
    observedAt: at(100),
    payload: syntheticStatus()
  }).source;
  source = observeSdcpDashboardSource(source, {
    type: "attributes_observed",
    sessionId,
    observedAt: at(200),
    payload: syntheticAttributes()
  }).source;
  assert.equal(getDashboardSourceView(source).phase, "ready");
  return source;
}

test("simulator and SDCP adapters produce the same protocol-neutral ready contract", async () => {
  const simulatorView = getDashboardSourceView(await createSimulatorDashboardSource());
  const sdcpView = getDashboardSourceView(readySource());

  assert.equal(sdcpView.localPrinterId, LOCAL_PRINTER_ID);
  assert.equal(sdcpView.driverId, "elegoo.sdcp-v3");
  assert.equal(sdcpView.lastObservationAt, at(200));
  assert.equal(simulatorView.localPrinterId, simulatorView.currentSnapshot?.id);
  assert.equal(simulatorView.driverId, simulatorView.currentSnapshot?.driverId);

  for (const view of [simulatorView, sdcpView]) {
    assert.equal(view.phase, "ready");
    assert.equal(view.connectionState, "connected");
    assert.equal(view.freshnessState, "fresh");
    assert.equal(view.summarySource, "current");
    assert.ok(view.localPrinterId !== undefined);
    assert.ok(view.driverId.length > 0);
    assert.ok(view.displayName !== undefined);
    assert.ok(view.model !== undefined);
    assert.ok(view.firmware !== undefined);
    assert.ok(view.lastObservationAt !== undefined);
    assert.ok(view.currentSnapshot !== undefined);
    assert.equal(view.retainedSnapshot, undefined);
    assert.deepEqual(view.capabilities, view.currentSnapshot.capabilities);
  }
});

test("projects disconnected and both waiting observation orders without snapshot data", () => {
  const initial = getDashboardSourceView(createSdcpSource());
  assert.equal(initial.phase, "disconnected");
  assert.equal(initial.connectionState, "disconnected");
  assert.equal(initial.freshnessState, "unavailable");
  assert.deepEqual(initial.capabilities, []);

  let statusFirst = start(createSdcpSource());
  statusFirst = observeSdcpDashboardSource(statusFirst, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: syntheticStatus()
  }).source;

  let attributesFirst = start(createSdcpSource());
  attributesFirst = observeSdcpDashboardSource(attributesFirst, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: syntheticAttributes()
  }).source;

  for (const source of [statusFirst, attributesFirst]) {
    const view = getDashboardSourceView(source);
    assert.equal(view.phase, "waiting");
    assert.equal(view.connectionState, "connected");
    assert.equal(view.freshnessState, "waiting");
    assert.equal(view.currentSnapshot, undefined);
    assert.equal(view.retainedSnapshot, undefined);
    assert.equal(view.lastObservationAt, undefined);
  }
});

test("projects stale and disconnected snapshots only as clearly labeled retained data", () => {
  const ready = readySource();
  const stale = evaluateSdcpDashboardFreshness(ready, {
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(1_200)
  });
  assert.equal(stale.disposition, "accepted");

  const staleView = getDashboardSourceView(stale.source);
  assert.equal(staleView.phase, "stale");
  assert.equal(staleView.freshnessState, "stale");
  assert.equal(staleView.summarySource, "retained");
  assert.equal(staleView.lastObservationAt, at(200));
  assert.equal(staleView.currentSnapshot, undefined);
  assert.equal(staleView.retainedSnapshot?.retentionReason, "stale");

  const disconnected = disconnectSdcpDashboardSource(stale.source, {
    sessionId: SESSION_ALPHA,
    observedAt: at(1_300)
  });
  assert.equal(disconnected.disposition, "accepted");

  const disconnectedView = getDashboardSourceView(disconnected.source);
  assert.equal(disconnectedView.phase, "disconnected");
  assert.equal(disconnectedView.connectionState, "disconnected");
  assert.equal(disconnectedView.freshnessState, "unavailable");
  assert.equal(disconnectedView.summarySource, "retained");
  assert.equal(disconnectedView.currentSnapshot, undefined);
  assert.equal(disconnectedView.retainedSnapshot?.retentionReason, "disconnected");
});

test("preserves reconnect and session isolation through the Stage 2 assembler", () => {
  let source = readySource();
  source = disconnectSdcpDashboardSource(source, {
    sessionId: SESSION_ALPHA,
    observedAt: at(300)
  }).source;
  source = start(source, SESSION_BETA, 400);
  assert.equal(getDashboardSourceView(source).phase, "waiting");
  assert.equal(getDashboardSourceView(source).retainedSnapshot, undefined);

  const oldSession = observeSdcpDashboardSource(source, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(500),
    payload: syntheticStatus()
  });
  assert.equal(oldSession.disposition, "closed_session");
  assert.equal(oldSession.source, source);

  source = observeSdcpDashboardSource(source, {
    type: "attributes_observed",
    sessionId: SESSION_BETA,
    observedAt: at(500),
    payload: syntheticAttributes()
  }).source;
  assert.equal(getDashboardSourceView(source).phase, "waiting");
  source = observeSdcpDashboardSource(source, {
    type: "status_observed",
    sessionId: SESSION_BETA,
    observedAt: at(600),
    payload: syntheticStatus()
  }).source;
  assert.equal(getDashboardSourceView(source).phase, "ready");
});

test("projects only concise errors and never exposes raw payload or session internals", () => {
  let source = start(createSdcpSource());
  source = observeSdcpDashboardSource(source, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: syntheticStatus({ SyntheticRawMarker: "MUST_NOT_ESCAPE" })
  }).source;
  source = observeSdcpDashboardSource(source, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(200),
    payload: { Name: "Synthetic Incomplete Identity", MainboardID: "SYNTHETIC-NOT-LOCAL" }
  }).source;

  const view = getDashboardSourceView(source);
  const serialized = JSON.stringify(view);
  assert.equal(view.phase, "invalid");
  assert.equal(view.connectionState, "connected");
  assert.equal(view.errorCategory, "identity");
  assert.equal(view.currentSnapshot, undefined);
  assert.equal(view.retainedSnapshot, undefined);
  assert.ok(!serialized.includes("MUST_NOT_ESCAPE"));
  assert.ok(!serialized.includes("SYNTHETIC-NOT-LOCAL"));
  assert.ok(!serialized.includes(SESSION_ALPHA));
  assert.ok(!serialized.includes("incomplete_identity"));

  const badConfiguration = getDashboardSourceView(
    createSdcpDashboardSource({ localPrinterId: LOCAL_PRINTER_ID, staleAfterMs: 0 })
  );
  assert.equal(badConfiguration.phase, "invalid");
  assert.equal(badConfiguration.connectionState, "disconnected");
  assert.equal(badConfiguration.errorCategory, "configuration");

  const invalidTimestamp = observeSdcpDashboardSource(start(createSdcpSource()), {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: "not-a-timestamp",
    payload: syntheticStatus()
  });
  assert.equal(getDashboardSourceView(invalidTimestamp.source).errorCategory, "observation");

  const evaluated = evaluateSdcpDashboardFreshness(readySource(), {
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(500)
  }).source;
  const clockRegression = evaluateSdcpDashboardFreshness(evaluated, {
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(499)
  });
  assert.equal(getDashboardSourceView(clockRegression.source).errorCategory, "clock");

  let missingStatus = start(createSdcpSource());
  missingStatus = observeSdcpDashboardSource(missingStatus, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: {}
  }).source;
  missingStatus = observeSdcpDashboardSource(missingStatus, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(200),
    payload: syntheticAttributes()
  }).source;
  assert.equal(getDashboardSourceView(missingStatus).errorCategory, "normalization");
});

test("returns defensive copies for simulator and SDCP views", async () => {
  for (const source of [await createSimulatorDashboardSource(), readySource()]) {
    const first = getDashboardSourceView(source);
    first.capabilities.push("motion");
    first.currentSnapshot?.capabilities.push("motion");
    if (first.currentSnapshot?.temperatures.nozzle !== undefined) {
      first.currentSnapshot.temperatures.nozzle.currentC = -999;
    }

    const second = getDashboardSourceView(source);
    assert.ok(!second.capabilities.includes("motion"));
    assert.ok(!second.currentSnapshot?.capabilities.includes("motion"));
    assert.notEqual(second.currentSnapshot?.temperatures.nozzle?.currentC, -999);
  }
});

test("preserves SDCP tick-unit and empty-CANVAS safety boundaries", () => {
  const snapshot = getDashboardSourceView(readySource()).currentSnapshot;
  assert.ok(snapshot?.job !== undefined);
  assert.equal(snapshot.job.progressPercent, 37.5);
  assert.ok(!("elapsedSeconds" in snapshot.job));
  assert.ok(!("remainingSeconds" in snapshot.job));
  assert.deepEqual(snapshot.multiMaterial, { system: "canvas", slots: [] });
});

test("exports no network, command, or printer-mutation surface", async () => {
  assert.deepEqual(Object.keys(dashboardSourceModule).sort(), [
    "createSdcpDashboardSource",
    "createSimulatorDashboardSource",
    "disconnectSdcpDashboardSource",
    "evaluateSdcpDashboardFreshness",
    "getDashboardSourceView",
    "observeSdcpDashboardSource"
  ]);

  const source = await createSimulatorDashboardSource();
  assert.ok(Object.isFrozen(source));
  assert.deepEqual(Object.keys(source), ["kind"]);
  assert.deepEqual(Object.getOwnPropertyNames(Object.getPrototypeOf(source)).sort(), ["constructor"]);
  assert.doesNotMatch(
    Object.keys(dashboardSourceModule).join(" "),
    /socket|network|connect(?!SdcpDashboardSource)|discover|request|command|mutate|control|send|poll/i
  );
});
