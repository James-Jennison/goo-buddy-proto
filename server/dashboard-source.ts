import type {
  DashboardErrorCategory,
  DashboardSource,
  DashboardSourceView
} from "../shared/dashboard-source.js";
import type { PrinterSnapshot } from "../shared/printer.js";
import {
  applySdcpObservation,
  createSdcpObservationAssembler,
  getSdcpObservationView,
  type SdcpAssemblyInvalidState,
  type SdcpObservationAssembler,
  type SdcpObservationDisposition,
  type SdcpObservationEvent
} from "./sdcp-observation-assembler.js";
import { SimulatedCentauriDriver } from "./simulator.js";

const SDCP_DRIVER_ID = "elegoo.sdcp-v3";

export type SdcpDashboardObservation = Extract<
  SdcpObservationEvent,
  { type: "session_started" | "status_observed" | "attributes_observed" }
>;

export interface DashboardSourceTransition {
  source: DashboardSource;
  disposition: SdcpObservationDisposition;
}

type SourceState =
  | {
      adapter: "simulator";
      localPrinterId: string;
      driverId: string;
      snapshot: PrinterSnapshot;
    }
  | {
      adapter: "sdcp";
      localPrinterId: string | undefined;
      driverId: typeof SDCP_DRIVER_ID;
      assembler: SdcpObservationAssembler;
    };

function cloneSnapshot(snapshot: PrinterSnapshot): PrinterSnapshot {
  return structuredClone(snapshot);
}

function snapshotSummary(snapshot: PrinterSnapshot): Pick<
  DashboardSourceView,
  "displayName" | "model" | "firmware" | "capabilities" | "lastObservationAt"
> {
  return {
    displayName: snapshot.displayName,
    model: snapshot.model,
    firmware: snapshot.firmware,
    capabilities: [...snapshot.capabilities],
    lastObservationAt: snapshot.observedAt
  };
}

function errorCategory(invalid: SdcpAssemblyInvalidState): DashboardErrorCategory {
  switch (invalid.reason) {
    case "invalid_local_printer_id":
    case "invalid_stale_threshold":
      return "configuration";
    case "clock_regression":
      return "clock";
    case "normalization_failed":
      return invalid.normalizationErrorCode === "incomplete_identity"
        ? "identity"
        : "normalization";
    case "invalid_session_id":
    case "invalid_timestamp":
    case "invalid_payload":
      return "observation";
  }
}

function simulatorView(state: Extract<SourceState, { adapter: "simulator" }>): DashboardSourceView {
  const snapshot = cloneSnapshot(state.snapshot);
  return {
    localPrinterId: state.localPrinterId,
    driverId: state.driverId,
    phase: "ready",
    connectionState: "connected",
    freshnessState: "fresh",
    ...snapshotSummary(snapshot),
    summarySource: "current",
    currentSnapshot: snapshot
  };
}

function sdcpView(state: Extract<SourceState, { adapter: "sdcp" }>): DashboardSourceView {
  const assembly = getSdcpObservationView(state.assembler);
  const base = {
    ...(state.localPrinterId !== undefined ? { localPrinterId: state.localPrinterId } : {}),
    driverId: state.driverId,
    capabilities: []
  };

  if (assembly.phase === "ready" && assembly.currentSnapshot !== undefined) {
    const snapshot = cloneSnapshot(assembly.currentSnapshot.snapshot);
    return {
      ...base,
      phase: "ready",
      connectionState: "connected",
      freshnessState: "fresh",
      ...snapshotSummary(snapshot),
      summarySource: "current",
      currentSnapshot: snapshot
    };
  }

  if (assembly.phase === "stale" && assembly.retainedSnapshot !== undefined) {
    const snapshot = cloneSnapshot(assembly.retainedSnapshot.snapshot);
    return {
      ...base,
      phase: "stale",
      connectionState: "connected",
      freshnessState: "stale",
      ...snapshotSummary(snapshot),
      summarySource: "retained",
      retainedSnapshot: {
        retentionReason: "stale",
        snapshot
      }
    };
  }

  if (assembly.phase === "disconnected") {
    if (assembly.retainedSnapshot !== undefined) {
      const snapshot = cloneSnapshot(assembly.retainedSnapshot.snapshot);
      return {
        ...base,
        phase: "disconnected",
        connectionState: "disconnected",
        freshnessState: "unavailable",
        ...snapshotSummary(snapshot),
        summarySource: "retained",
        retainedSnapshot: {
          retentionReason: "disconnected",
          snapshot
        }
      };
    }

    return {
      ...base,
      phase: "disconnected",
      connectionState: "disconnected",
      freshnessState: "unavailable"
    };
  }

  if (assembly.phase === "invalid" && assembly.invalid !== undefined) {
    return {
      ...base,
      phase: "invalid",
      connectionState: assembly.activeSessionId === undefined ? "disconnected" : "connected",
      freshnessState: "invalid",
      errorCategory: errorCategory(assembly.invalid)
    };
  }

  return {
    ...base,
    phase: "waiting",
    connectionState: "connected",
    freshnessState: "waiting"
  };
}

const sourceStates = new WeakMap<InternalDashboardSource, SourceState>();

class InternalDashboardSource implements DashboardSource {
  readonly kind = "dashboard-source" as const;

  constructor(state: SourceState) {
    sourceStates.set(this, state);
    Object.freeze(this);
  }
}

function sourceState(source: DashboardSource): SourceState {
  if (!(source instanceof InternalDashboardSource)) {
    throw new TypeError("Source must be created by a Goo Buddy dashboard-source factory");
  }

  const state = sourceStates.get(source);
  if (state === undefined) {
    throw new TypeError("Dashboard source state is unavailable");
  }

  return state;
}

function sdcpState(source: DashboardSource): Extract<SourceState, { adapter: "sdcp" }> {
  const state = sourceState(source);
  if (state.adapter !== "sdcp") {
    throw new TypeError("SDCP observation operations require an SDCP dashboard source");
  }

  return state;
}

function transition(
  source: DashboardSource,
  event: SdcpObservationEvent
): DashboardSourceTransition {
  const state = sdcpState(source);
  const result = applySdcpObservation(state.assembler, event);
  return {
    source:
      result.assembler === state.assembler
        ? source
        : new InternalDashboardSource({ ...state, assembler: result.assembler }),
    disposition: result.disposition
  };
}

export async function createSimulatorDashboardSource(): Promise<DashboardSource> {
  const driver = new SimulatedCentauriDriver();
  const snapshot = cloneSnapshot(await driver.snapshot());
  return new InternalDashboardSource({
    adapter: "simulator",
    localPrinterId: snapshot.id,
    driverId: snapshot.driverId,
    snapshot
  });
}

export function createSdcpDashboardSource(input: {
  localPrinterId: string;
  staleAfterMs: number;
}): DashboardSource {
  const assembler = createSdcpObservationAssembler(input);
  const assembly = getSdcpObservationView(assembler);
  return new InternalDashboardSource({
    adapter: "sdcp",
    ...(assembly.invalid?.reason === "invalid_local_printer_id"
      ? { localPrinterId: undefined }
      : { localPrinterId: input.localPrinterId }),
    driverId: SDCP_DRIVER_ID,
    assembler
  });
}

export function observeSdcpDashboardSource(
  source: DashboardSource,
  observation: SdcpDashboardObservation
): DashboardSourceTransition {
  return transition(source, observation);
}

export function evaluateSdcpDashboardFreshness(
  source: DashboardSource,
  input: { sessionId: string; evaluatedAt: string }
): DashboardSourceTransition {
  return transition(source, { type: "freshness_evaluated", ...input });
}

export function disconnectSdcpDashboardSource(
  source: DashboardSource,
  input: { sessionId: string; observedAt: string }
): DashboardSourceTransition {
  return transition(source, { type: "disconnected", ...input });
}

export function getDashboardSourceView(source: DashboardSource): DashboardSourceView {
  const state = sourceState(source);
  return state.adapter === "simulator" ? simulatorView(state) : sdcpView(state);
}
