import assert from "node:assert/strict";
import test from "node:test";
import * as assemblerModule from "../server/sdcp-observation-assembler.js";
import {
  applySdcpObservation,
  createSdcpObservationAssembler,
  getSdcpObservationView,
  type SdcpObservationAssembler,
  type SdcpObservationEvent
} from "../server/sdcp-observation-assembler.js";

const BASE_TIME_MS = Date.parse("2035-01-01T00:00:00.000Z");
const LOCAL_PRINTER_ID = "synthetic-local-stage2-printer";
const SESSION_ALPHA = "synthetic-session-alpha";
const SESSION_BETA = "synthetic-session-beta";

function at(offsetMs: number): string {
  return new Date(BASE_TIME_MS + offsetMs).toISOString();
}

function syntheticStatus(overrides: Record<string, unknown> = {}): unknown {
  return {
    CurrentStatus: 1,
    CurrenCoord: "10.5,20.25,30.75",
    PrintInfo: {
      Status: 1,
      CurrentTicks: 9,
      TotalTicks: 40,
      Filename: "synthetic-stage2-job.gcode",
      ErrorNumber: 0
    },
    ...overrides
  };
}

function syntheticAttributes(overrides: Record<string, unknown> = {}): unknown {
  return {
    Name: "Synthetic Stage 2 Printer",
    MachineName: "Synthetic Session Model",
    FirmwareVersion: "SYNTHETIC-STAGE2-1",
    Capabilities: ["JOB_STATUS", "CANVAS"],
    ...overrides
  };
}

function createAssembler(staleAfterMs = 1_000): SdcpObservationAssembler {
  return createSdcpObservationAssembler({
    localPrinterId: LOCAL_PRINTER_ID,
    staleAfterMs
  });
}

function apply(
  assembler: SdcpObservationAssembler,
  event: SdcpObservationEvent
): { assembler: SdcpObservationAssembler; disposition: string } {
  return applySdcpObservation(assembler, event);
}

function started(
  assembler: SdcpObservationAssembler,
  sessionId = SESSION_ALPHA,
  offsetMs = 0
): SdcpObservationAssembler {
  const transition = apply(assembler, {
    type: "session_started",
    sessionId,
    observedAt: at(offsetMs)
  });
  assert.equal(transition.disposition, "accepted");
  return transition.assembler;
}

function readyAssembler(
  staleAfterMs = 1_000,
  sessionId = SESSION_ALPHA
): SdcpObservationAssembler {
  let assembler = started(createAssembler(staleAfterMs), sessionId);
  assembler = apply(assembler, {
    type: "status_observed",
    sessionId,
    observedAt: at(100),
    payload: syntheticStatus()
  }).assembler;
  assembler = apply(assembler, {
    type: "attributes_observed",
    sessionId,
    observedAt: at(200),
    payload: syntheticAttributes()
  }).assembler;
  assert.equal(getSdcpObservationView(assembler).phase, "ready");
  return assembler;
}

test("starts disconnected and models both valid observation orders", () => {
  const initial = createAssembler();
  assert.deepEqual(getSdcpObservationView(initial), {
    phase: "disconnected",
    staleAfterMs: 1_000
  });

  let statusFirst = started(initial);
  statusFirst = apply(statusFirst, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: syntheticStatus()
  }).assembler;
  assert.equal(getSdcpObservationView(statusFirst).phase, "waiting_for_attributes");
  statusFirst = apply(statusFirst, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(200),
    payload: syntheticAttributes()
  }).assembler;

  let attributesFirst = started(createAssembler());
  attributesFirst = apply(attributesFirst, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(200),
    payload: syntheticAttributes()
  }).assembler;
  assert.equal(getSdcpObservationView(attributesFirst).phase, "waiting_for_status");
  attributesFirst = apply(attributesFirst, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: syntheticStatus()
  }).assembler;

  const statusFirstView = getSdcpObservationView(statusFirst);
  const attributesFirstView = getSdcpObservationView(attributesFirst);
  assert.equal(statusFirstView.phase, "ready");
  assert.equal(attributesFirstView.phase, "ready");
  assert.deepEqual(statusFirstView.currentSnapshot?.snapshot, attributesFirstView.currentSnapshot?.snapshot);
  assert.equal(statusFirstView.currentSnapshot?.snapshot.observedAt, at(200));
});

test("isolates sessions and rejects superseded, closed, and unknown session events", () => {
  let assembler = started(createAssembler(), SESSION_ALPHA);
  assembler = apply(assembler, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: syntheticStatus()
  }).assembler;

  assembler = started(assembler, SESSION_BETA, 200);
  assert.equal(getSdcpObservationView(assembler).phase, "waiting_for_status");

  const superseded = apply(assembler, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(300),
    payload: syntheticAttributes()
  });
  assert.equal(superseded.disposition, "closed_session");

  const unknown = apply(assembler, {
    type: "status_observed",
    sessionId: "synthetic-session-never-started",
    observedAt: at(300),
    payload: syntheticStatus()
  });
  assert.equal(unknown.disposition, "unknown_session");

  const reusedClosed = apply(assembler, {
    type: "session_started",
    sessionId: SESSION_ALPHA,
    observedAt: at(300)
  });
  assert.equal(reusedClosed.disposition, "closed_session");

  assembler = apply(assembler, {
    type: "attributes_observed",
    sessionId: SESSION_BETA,
    observedAt: at(300),
    payload: syntheticAttributes()
  }).assembler;
  assert.equal(getSdcpObservationView(assembler).phase, "waiting_for_status");
  assembler = apply(assembler, {
    type: "status_observed",
    sessionId: SESSION_BETA,
    observedAt: at(400),
    payload: syntheticStatus()
  }).assembler;

  const ready = getSdcpObservationView(assembler);
  assert.equal(ready.phase, "ready");
  assert.equal(ready.currentSnapshot?.sessionId, SESSION_BETA);
});

test("disconnects, labels retained data, and requires a complete reconnect session", () => {
  let assembler = readyAssembler();
  const disconnected = apply(assembler, {
    type: "disconnected",
    sessionId: SESSION_ALPHA,
    observedAt: at(300)
  });
  assert.equal(disconnected.disposition, "accepted");
  assembler = disconnected.assembler;

  const disconnectedView = getSdcpObservationView(assembler);
  assert.equal(disconnectedView.phase, "disconnected");
  assert.equal(disconnectedView.currentSnapshot, undefined);
  assert.equal(disconnectedView.retainedSnapshot?.retentionReason, "disconnected");
  assert.equal(disconnectedView.retainedSnapshot?.sessionId, SESSION_ALPHA);

  const closedEvent = apply(assembler, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(400),
    payload: syntheticStatus()
  });
  assert.equal(closedEvent.disposition, "closed_session");

  assembler = started(assembler, SESSION_BETA, 400);
  assert.equal(getSdcpObservationView(assembler).retainedSnapshot, undefined);
  assembler = apply(assembler, {
    type: "attributes_observed",
    sessionId: SESSION_BETA,
    observedAt: at(500),
    payload: syntheticAttributes()
  }).assembler;
  assert.equal(getSdcpObservationView(assembler).phase, "waiting_for_status");
  assembler = apply(assembler, {
    type: "status_observed",
    sessionId: SESSION_BETA,
    observedAt: at(600),
    payload: syntheticStatus()
  }).assembler;
  assert.equal(getSdcpObservationView(assembler).phase, "ready");
  assert.equal(getSdcpObservationView(assembler).currentSnapshot?.sessionId, SESSION_BETA);
});

test("uses first-write-wins for equal same-kind timestamps while allowing cross-kind equality", () => {
  let assembler = started(createAssembler());
  assembler = apply(assembler, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: syntheticStatus()
  }).assembler;

  const duplicate = apply(assembler, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: { CurrentStatus: 999 }
  });
  assert.equal(duplicate.disposition, "duplicate");
  assert.equal(duplicate.assembler, assembler);

  const older = apply(assembler, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(50),
    payload: syntheticStatus()
  });
  assert.equal(older.disposition, "older");
  assert.equal(older.assembler, assembler);

  assembler = apply(assembler, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: syntheticAttributes()
  }).assembler;
  assert.equal(getSdcpObservationView(assembler).phase, "ready");
  assert.equal(getSdcpObservationView(assembler).currentSnapshot?.snapshot.state, "printing");

  const disconnectAtEqualTimestamp = apply(assembler, {
    type: "disconnected",
    sessionId: SESSION_ALPHA,
    observedAt: at(100)
  });
  assert.equal(disconnectAtEqualTimestamp.disposition, "accepted");
  const repeatedDisconnect = apply(disconnectAtEqualTimestamp.assembler, {
    type: "disconnected",
    sessionId: SESSION_ALPHA,
    observedAt: at(100)
  });
  assert.equal(repeatedDisconnect.disposition, "closed_session");
});

test("evaluates immediately before, exactly at, and after the stale boundary", () => {
  const ready = readyAssembler(1_000);
  const snapshotObservedAt = getSdcpObservationView(ready).currentSnapshot?.snapshot.observedAt;
  assert.equal(snapshotObservedAt, at(200));

  const before = apply(ready, {
    type: "freshness_evaluated",
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(1_199)
  });
  assert.equal(getSdcpObservationView(before.assembler).phase, "ready");
  assert.ok(getSdcpObservationView(before.assembler).currentSnapshot !== undefined);

  const exact = apply(ready, {
    type: "freshness_evaluated",
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(1_200)
  });
  const exactView = getSdcpObservationView(exact.assembler);
  assert.equal(exactView.phase, "stale");
  assert.equal(exactView.currentSnapshot, undefined);
  assert.equal(exactView.retainedSnapshot?.retentionReason, "stale");

  const after = apply(ready, {
    type: "freshness_evaluated",
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(1_201)
  });
  assert.equal(getSdcpObservationView(after.assembler).phase, "stale");
  assert.equal(getSdcpObservationView(ready).phase, "ready");
});

test("fails closed on clock regression and recovers through a later explicit evaluation", () => {
  let assembler = readyAssembler(10_000);
  assembler = apply(assembler, {
    type: "freshness_evaluated",
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(500)
  }).assembler;
  assert.equal(getSdcpObservationView(assembler).phase, "ready");

  const duplicateEvaluation = apply(assembler, {
    type: "freshness_evaluated",
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(500)
  });
  assert.equal(duplicateEvaluation.disposition, "duplicate");
  assert.equal(duplicateEvaluation.assembler, assembler);

  const regressedNewSession = apply(assembler, {
    type: "session_started",
    sessionId: SESSION_BETA,
    observedAt: at(499)
  });
  assert.equal(regressedNewSession.disposition, "invalid");
  assert.equal(getSdcpObservationView(regressedNewSession.assembler).invalid?.reason, "clock_regression");

  const regression = apply(assembler, {
    type: "freshness_evaluated",
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(499)
  });
  assert.equal(regression.disposition, "invalid");
  assert.equal(getSdcpObservationView(regression.assembler).phase, "invalid");
  assert.equal(getSdcpObservationView(regression.assembler).invalid?.reason, "clock_regression");

  const recovery = apply(regression.assembler, {
    type: "freshness_evaluated",
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(501)
  });
  assert.equal(recovery.disposition, "accepted");
  assert.equal(getSdcpObservationView(recovery.assembler).phase, "ready");

  const beforeObservation = apply(readyAssembler(), {
    type: "freshness_evaluated",
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(199)
  });
  assert.equal(getSdcpObservationView(beforeObservation.assembler).invalid?.reason, "clock_regression");
});

test("rejects invalid thresholds, identifiers, and timestamps", () => {
  for (const staleAfterMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const invalid = createSdcpObservationAssembler({
      localPrinterId: LOCAL_PRINTER_ID,
      staleAfterMs
    });
    assert.equal(getSdcpObservationView(invalid).phase, "invalid");
    assert.equal(getSdcpObservationView(invalid).invalid?.reason, "invalid_stale_threshold");
  }

  const invalidLocalId = createSdcpObservationAssembler({ localPrinterId: " ", staleAfterMs: 1_000 });
  assert.equal(getSdcpObservationView(invalidLocalId).invalid?.reason, "invalid_local_printer_id");

  const invalidSession = apply(createAssembler(), {
    type: "session_started",
    sessionId: " ",
    observedAt: at(0)
  });
  assert.equal(getSdcpObservationView(invalidSession.assembler).invalid?.reason, "invalid_session_id");

  for (const observedAt of ["not-a-timestamp", "2035-02-30T00:00:00Z"]) {
    const invalidTimestamp = apply(createAssembler(), {
      type: "session_started",
      sessionId: SESSION_ALPHA,
      observedAt
    });
    assert.equal(invalidTimestamp.disposition, "invalid");
    assert.equal(getSdcpObservationView(invalidTimestamp.assembler).invalid?.reason, "invalid_timestamp");
  }

  const active = started(createAssembler());
  const invalidObservationTime = apply(active, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: "not-a-timestamp",
    payload: syntheticStatus()
  });
  assert.equal(invalidObservationTime.disposition, "invalid");
  assert.equal(getSdcpObservationView(invalidObservationTime.assembler).invalid?.reason, "invalid_timestamp");

  const invalidEvaluationTime = apply(readyAssembler(), {
    type: "freshness_evaluated",
    sessionId: SESSION_ALPHA,
    evaluatedAt: "not-a-timestamp"
  });
  assert.equal(invalidEvaluationTime.disposition, "invalid");
  assert.equal(getSdcpObservationView(invalidEvaluationTime.assembler).invalid?.reason, "invalid_timestamp");
});

test("invalid observations do not corrupt the last valid snapshot and valid replacements recover", () => {
  let assembler = readyAssembler();
  const original = getSdcpObservationView(assembler).currentSnapshot?.snapshot;

  const invalidAttributes = apply(assembler, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(300),
    payload: { Name: "Synthetic Incomplete Identity" }
  });
  assert.equal(invalidAttributes.disposition, "invalid");
  assert.equal(getSdcpObservationView(invalidAttributes.assembler).phase, "invalid");
  assert.equal(
    getSdcpObservationView(invalidAttributes.assembler).invalid?.normalizationErrorCode,
    "incomplete_identity"
  );

  const recovered = apply(invalidAttributes.assembler, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(300),
    payload: syntheticAttributes({ Name: "Synthetic Recovered Printer" })
  });
  assert.equal(recovered.disposition, "accepted");
  assert.equal(getSdcpObservationView(recovered.assembler).phase, "ready");
  assert.equal(
    getSdcpObservationView(recovered.assembler).currentSnapshot?.snapshot.displayName,
    "Synthetic Recovered Printer"
  );

  const invalidAgain = apply(recovered.assembler, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(400),
    payload: {}
  });
  assert.equal(invalidAgain.disposition, "invalid");
  assert.equal(getSdcpObservationView(invalidAgain.assembler).phase, "invalid");
  const disconnected = apply(invalidAgain.assembler, {
    type: "disconnected",
    sessionId: SESSION_ALPHA,
    observedAt: at(500)
  });
  const retained = getSdcpObservationView(disconnected.assembler).retainedSnapshot;
  assert.equal(retained?.retentionReason, "disconnected");
  assert.notDeepEqual(retained?.snapshot, original);
  assert.equal(retained?.snapshot.displayName, "Synthetic Recovered Printer");
});

test("fails closed on uncloneable payloads and recovers with a valid observation", () => {
  let assembler = started(createAssembler());
  const invalidPayload = apply(assembler, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: { syntheticFunction: () => "not-cloneable" }
  });
  assert.equal(invalidPayload.disposition, "invalid");
  assert.equal(getSdcpObservationView(invalidPayload.assembler).invalid?.reason, "invalid_payload");

  assembler = apply(invalidPayload.assembler, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: syntheticStatus()
  }).assembler;
  assembler = apply(assembler, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(200),
    payload: syntheticAttributes()
  }).assembler;
  assert.equal(getSdcpObservationView(assembler).phase, "ready");
});

test("recovers from stale only after a newer valid same-session observation", () => {
  const ready = readyAssembler(1_000);
  const stale = apply(ready, {
    type: "freshness_evaluated",
    sessionId: SESSION_ALPHA,
    evaluatedAt: at(1_200)
  }).assembler;
  assert.equal(getSdcpObservationView(stale).phase, "stale");

  const recovered = apply(stale, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(1_201),
    payload: syntheticStatus({ CurrenCoord: "11,22,33" })
  });
  assert.equal(recovered.disposition, "accepted");
  const recoveredView = getSdcpObservationView(recovered.assembler);
  assert.equal(recoveredView.phase, "ready");
  assert.deepEqual(recoveredView.currentSnapshot?.snapshot.toolheadPosition, { x: 11, y: 22, z: 33 });
});

test("preserves Stage 1 tick-unit and CANVAS safety boundaries", () => {
  const view = getSdcpObservationView(readyAssembler());
  const job = view.currentSnapshot?.snapshot.job;
  assert.ok(job !== undefined);
  assert.equal(job.progressPercent, 22.5);
  assert.ok(!("elapsedSeconds" in job));
  assert.ok(!("remainingSeconds" in job));
  assert.deepEqual(view.currentSnapshot?.snapshot.multiMaterial, { system: "canvas", slots: [] });
});

test("exposes sanitized immutable views and no network or mutation module surface", () => {
  let assembler = started(createAssembler());
  assembler = apply(assembler, {
    type: "status_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(100),
    payload: syntheticStatus({ SyntheticRawPayloadMarker: "MUST_NOT_ESCAPE" })
  }).assembler;
  assembler = apply(assembler, {
    type: "attributes_observed",
    sessionId: SESSION_ALPHA,
    observedAt: at(200),
    payload: syntheticAttributes()
  }).assembler;

  const firstView = getSdcpObservationView(assembler);
  assert.ok(!JSON.stringify(firstView).includes("MUST_NOT_ESCAPE"));
  firstView.currentSnapshot?.snapshot.capabilities.push("motion");
  assert.ok(!getSdcpObservationView(assembler).currentSnapshot?.snapshot.capabilities.includes("motion"));

  assert.deepEqual(Object.keys(assemblerModule).sort(), [
    "applySdcpObservation",
    "createSdcpObservationAssembler",
    "getSdcpObservationView"
  ]);
  assert.deepEqual(Object.keys(assembler), ["kind"]);
  const prototypeNames = Object.getOwnPropertyNames(Object.getPrototypeOf(assembler)).sort();
  assert.deepEqual(prototypeNames, ["apply", "constructor", "view"]);
  assert.doesNotMatch(
    [...Object.keys(assemblerModule), ...prototypeNames].join(" "),
    /socket|network|connect|discover|request|command|mutate|write|send/i
  );
});
