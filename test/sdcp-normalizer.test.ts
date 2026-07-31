import assert from "node:assert/strict";
import test from "node:test";
import * as sdcpNormalizer from "../server/sdcp-normalizer.js";
import {
  SdcpNormalizationError,
  normalizeSdcpSnapshot
} from "../server/sdcp-normalizer.js";
import {
  SYNTHETIC_LOCAL_PRINTER_ID,
  SYNTHETIC_OBSERVED_AT,
  syntheticDirectAttributesPayload,
  syntheticNestedAttributesPayload,
  syntheticNestedStatusPayload
} from "./fixtures/sdcp.js";

function normalizationErrorCode(action: () => unknown): string | undefined {
  try {
    action();
    return undefined;
  } catch (error) {
    assert.ok(error instanceof SdcpNormalizationError);
    return error.code;
  }
}

test("normalizes nested Data/Status with separately nested Attributes", () => {
  const snapshot = normalizeSdcpSnapshot({
    localPrinterId: SYNTHETIC_LOCAL_PRINTER_ID,
    observedAt: SYNTHETIC_OBSERVED_AT,
    statusPayload: syntheticNestedStatusPayload,
    attributesPayload: syntheticNestedAttributesPayload
  });

  assert.equal(snapshot.id, SYNTHETIC_LOCAL_PRINTER_ID);
  assert.notEqual(snapshot.id, "SYNTHETIC-MAINBOARD-ID-NOT-A-LOCAL-ID");
  assert.equal(snapshot.driverId, "elegoo.sdcp-v3");
  assert.equal(snapshot.displayName, "Synthetic Workshop Printer");
  assert.equal(snapshot.model, "Synthetic Centauri-Compatible");
  assert.equal(snapshot.firmware, "SYNTHETIC-3.0.0");
  assert.equal(snapshot.state, "printing");
  assert.deepEqual(snapshot.temperatures, {
    nozzle: { currentC: 214.5, targetC: 215 },
    bed: { currentC: 59.5, targetC: 60 },
    chamber: { currentC: 31.25, targetC: 35 }
  });
  assert.deepEqual(snapshot.toolheadPosition, { x: 12.5, y: 34.25, z: 6.75 });
  assert.ok(snapshot.job !== undefined);
  assert.deepEqual(snapshot.job, {
    filename: "synthetic-benchmark.gcode",
    progressPercent: 25,
    currentLayer: 25,
    totalLayers: 100
  });
  assert.ok(!("elapsedSeconds" in snapshot.job));
  assert.ok(!("remainingSeconds" in snapshot.job));
  assert.deepEqual(snapshot.capabilities, [
    "temperature",
    "job_status",
    "camera",
    "file_transfer",
    "job_control",
    "motion",
    "enclosure",
    "history",
    "multi_material"
  ]);
  assert.deepEqual(snapshot.multiMaterial, { system: "canvas", slots: [] });
});

test("normalizes direct status and attribute records, including corrected CurrentCoord", () => {
  const snapshot = normalizeSdcpSnapshot({
    localPrinterId: "synthetic-local-printer-direct",
    observedAt: "2030-02-03T04:05:06Z",
    statusPayload: {
      CurrentStatus: 0,
      CurrentCoord: "1.25,2.5,3.75"
    },
    attributesPayload: syntheticDirectAttributesPayload
  });

  assert.equal(snapshot.state, "idle");
  assert.equal(snapshot.observedAt, "2030-02-03T04:05:06.000Z");
  assert.deepEqual(snapshot.toolheadPosition, { x: 1.25, y: 2.5, z: 3.75 });
  assert.deepEqual(snapshot.capabilities, ["multi_material"]);
  assert.deepEqual(snapshot.multiMaterial, { system: "unknown", slots: [] });
});

test("normalizes root Status and Attributes containers and documented pause status", () => {
  const snapshot = normalizeSdcpSnapshot({
    localPrinterId: "synthetic-local-printer-paused",
    observedAt: SYNTHETIC_OBSERVED_AT,
    statusPayload: {
      Status: {
        CurrentStatus: [1],
        PrintInfo: {
          Status: 6,
          CurrentTicks: 30,
          TotalTicks: 60,
          Filename: "synthetic-paused-job.gcode",
          ErrorNumber: 0
        }
      },
      Attributes: {
        Name: "Synthetic Paused Printer",
        MachineName: "Synthetic Container Model",
        FirmwareVersion: "SYNTHETIC-CONTAINER-1",
        Capabilities: ["JOB_STATUS"]
      }
    }
  });

  assert.equal(snapshot.state, "paused");
  assert.equal(snapshot.job?.progressPercent, 50);
  assert.ok(snapshot.job !== undefined);
  assert.ok(!("elapsedSeconds" in snapshot.job));
  assert.ok(!("remainingSeconds" in snapshot.job));
});

test("uses ticks only as a dimensionless progress ratio", () => {
  const snapshot = normalizeSdcpSnapshot({
    localPrinterId: "synthetic-local-printer-tick-ratio",
    observedAt: SYNTHETIC_OBSERVED_AT,
    statusPayload: {
      CurrentStatus: 1,
      PrintInfo: {
        Status: 1,
        CurrentTicks: 9,
        TotalTicks: 40,
        Filename: "synthetic-tick-ratio.gcode",
        ErrorNumber: 0
      }
    },
    attributesPayload: syntheticDirectAttributesPayload
  });

  assert.ok(snapshot.job !== undefined);
  assert.equal(snapshot.job.progressPercent, 22.5);
  assert.ok(!("elapsedSeconds" in snapshot.job));
  assert.ok(!("remainingSeconds" in snapshot.job));
});

test("omits malformed coordinate strings conservatively", () => {
  for (const coordinateKey of ["CurrenCoord", "CurrentCoord"] as const) {
    for (const coordinate of ["1,2", "1,2,3,4", "1,,3", "1,not-a-number,3", "1,Infinity,3"]) {
      const snapshot = normalizeSdcpSnapshot({
        localPrinterId: SYNTHETIC_LOCAL_PRINTER_ID,
        observedAt: SYNTHETIC_OBSERVED_AT,
        statusPayload: {
          CurrentStatus: 0,
          [coordinateKey]: coordinate
        },
        attributesPayload: syntheticDirectAttributesPayload
      });

      assert.ok(!("toolheadPosition" in snapshot));
    }
  }
});

test("normalizes an unknown or ambiguous machine state conservatively to error", () => {
  for (const currentStatus of [999, [0, 1], ["synthetic-unknown"]]) {
    const snapshot = normalizeSdcpSnapshot({
      localPrinterId: SYNTHETIC_LOCAL_PRINTER_ID,
      observedAt: SYNTHETIC_OBSERVED_AT,
      statusPayload: {
        CurrentStatus: currentStatus,
        PrintInfo: { Status: 6 }
      },
      attributesPayload: syntheticDirectAttributesPayload
    });

    assert.equal(snapshot.state, "error");
  }
});

test("rejects a missing status record with a typed error", () => {
  assert.equal(
    normalizationErrorCode(() =>
      normalizeSdcpSnapshot({
        localPrinterId: SYNTHETIC_LOCAL_PRINTER_ID,
        observedAt: SYNTHETIC_OBSERVED_AT,
        statusPayload: { Data: { Status: {} } },
        attributesPayload: syntheticDirectAttributesPayload
      })
    ),
    "missing_status"
  );
});

test("rejects incomplete printer identity with a typed error", () => {
  assert.equal(
    normalizationErrorCode(() =>
      normalizeSdcpSnapshot({
        localPrinterId: SYNTHETIC_LOCAL_PRINTER_ID,
        observedAt: SYNTHETIC_OBSERVED_AT,
        statusPayload: { CurrentStatus: 0 },
        attributesPayload: {
          Name: "Synthetic Incomplete Printer",
          MachineName: "Synthetic Incomplete Model"
        }
      })
    ),
    "incomplete_identity"
  );
});

test("rejects an invalid observation timestamp with a typed error", () => {
  for (const observedAt of ["not-a-timestamp", "2030-02-30T04:05:06Z"]) {
    assert.equal(
      normalizationErrorCode(() =>
        normalizeSdcpSnapshot({
          localPrinterId: SYNTHETIC_LOCAL_PRINTER_ID,
          observedAt,
          statusPayload: syntheticNestedStatusPayload,
          attributesPayload: syntheticNestedAttributesPayload
        })
      ),
      "invalid_timestamp"
    );
  }
});

test("exports normalization only, with no printer mutation or network surface", () => {
  assert.deepEqual(Object.keys(sdcpNormalizer).sort(), ["SdcpNormalizationError", "normalizeSdcpSnapshot"]);
  assert.deepEqual(Object.getOwnPropertyNames(SdcpNormalizationError.prototype).sort(), ["constructor"]);
});
