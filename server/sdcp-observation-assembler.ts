import type { PrinterSnapshot } from "../shared/printer.js";
import {
  SdcpNormalizationError,
  normalizeSdcpSnapshot,
  type SdcpNormalizationErrorCode
} from "./sdcp-normalizer.js";

export type SdcpAssemblyPhase =
  | "disconnected"
  | "waiting_for_attributes"
  | "waiting_for_status"
  | "ready"
  | "stale"
  | "invalid";

export type SdcpObservationDisposition =
  | "accepted"
  | "duplicate"
  | "older"
  | "unknown_session"
  | "closed_session"
  | "invalid";

export type SdcpAssemblyInvalidReason =
  | "invalid_local_printer_id"
  | "invalid_stale_threshold"
  | "invalid_session_id"
  | "invalid_timestamp"
  | "clock_regression"
  | "invalid_payload"
  | "normalization_failed";

export type SdcpObservationEvent =
  | {
      type: "session_started";
      sessionId: string;
      observedAt: string;
    }
  | {
      type: "status_observed";
      sessionId: string;
      observedAt: string;
      payload: unknown;
    }
  | {
      type: "attributes_observed";
      sessionId: string;
      observedAt: string;
      payload: unknown;
    }
  | {
      type: "disconnected";
      sessionId: string;
      observedAt: string;
    }
  | {
      type: "freshness_evaluated";
      sessionId: string;
      evaluatedAt: string;
    };

export interface SdcpCurrentSnapshot {
  sessionId: string;
  statusObservedAt: string;
  attributesObservedAt: string;
  snapshot: PrinterSnapshot;
}

export interface SdcpRetainedSnapshot extends SdcpCurrentSnapshot {
  retentionReason: "stale" | "disconnected";
}

export interface SdcpAssemblyInvalidState {
  reason: SdcpAssemblyInvalidReason;
  normalizationErrorCode?: SdcpNormalizationErrorCode;
}

export interface SdcpObservationAssemblyView {
  phase: SdcpAssemblyPhase;
  staleAfterMs?: number;
  activeSessionId?: string;
  currentSnapshot?: SdcpCurrentSnapshot;
  retainedSnapshot?: SdcpRetainedSnapshot;
  invalid?: SdcpAssemblyInvalidState;
}

export interface SdcpObservationAssembler {
  readonly kind: "sdcp-observation-assembler";
}

export interface SdcpObservationTransition {
  assembler: SdcpObservationAssembler;
  disposition: SdcpObservationDisposition;
}

interface ParsedTimestamp {
  iso: string;
  milliseconds: number;
}

interface Observation {
  observedAt: string;
  milliseconds: number;
  payload: unknown;
}

interface AssembledSnapshot {
  sessionId: string;
  statusObservedAt: string;
  attributesObservedAt: string;
  snapshotObservedAtMs: number;
  snapshot: PrinterSnapshot;
}

interface ActiveSession {
  id: string;
  startedAt: string;
  startedAtMs: number;
  latestAcceptedMs: number;
  lastFreshnessEvaluationMs: number | undefined;
  status: Observation | undefined;
  attributes: Observation | undefined;
  assembled: AssembledSnapshot | undefined;
}

interface InternalState {
  localPrinterId: string | undefined;
  staleAfterMs: number | undefined;
  configurationValid: boolean;
  phase: SdcpAssemblyPhase;
  activeSession: ActiveSession | undefined;
  closedSessionIds: Set<string>;
  latestAcceptedMs: number | undefined;
  lastKnownSnapshot: AssembledSnapshot | undefined;
  invalid: SdcpAssemblyInvalidState | undefined;
}

const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function parseTimestamp(value: unknown): ParsedTimestamp | undefined {
  const match = typeof value === "string" ? TIMESTAMP_PATTERN.exec(value) : null;
  if (match === null) {
    return undefined;
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const daysInMonth = month >= 1 && month <= 12 ? new Date(Date.UTC(year, month, 0)).getUTCDate() : 0;
  const milliseconds = Date.parse(match[0]);

  if (
    !Number.isFinite(milliseconds) ||
    day < 1 ||
    day > daysInMonth ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return undefined;
  }

  return { iso: new Date(milliseconds).toISOString(), milliseconds };
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim();
}

function cloneSnapshot(snapshot: PrinterSnapshot): PrinterSnapshot {
  return {
    id: snapshot.id,
    driverId: snapshot.driverId,
    displayName: snapshot.displayName,
    model: snapshot.model,
    firmware: snapshot.firmware,
    state: snapshot.state,
    observedAt: snapshot.observedAt,
    capabilities: [...snapshot.capabilities],
    temperatures: {
      ...(snapshot.temperatures.nozzle !== undefined
        ? { nozzle: { ...snapshot.temperatures.nozzle } }
        : {}),
      ...(snapshot.temperatures.bed !== undefined ? { bed: { ...snapshot.temperatures.bed } } : {}),
      ...(snapshot.temperatures.chamber !== undefined
        ? { chamber: { ...snapshot.temperatures.chamber } }
        : {})
    },
    ...(snapshot.toolheadPosition !== undefined
      ? { toolheadPosition: { ...snapshot.toolheadPosition } }
      : {}),
    ...(snapshot.job !== undefined ? { job: { ...snapshot.job } } : {}),
    ...(snapshot.multiMaterial !== undefined
      ? {
          multiMaterial: {
            system: snapshot.multiMaterial.system,
            ...(snapshot.multiMaterial.activeSlotId !== undefined
              ? { activeSlotId: snapshot.multiMaterial.activeSlotId }
              : {}),
            slots: snapshot.multiMaterial.slots.map((slot) => ({ ...slot }))
          }
        }
      : {})
  };
}

function cloneActiveSession(session: ActiveSession): ActiveSession {
  return {
    ...session,
    status: session.status,
    attributes: session.attributes,
    assembled: session.assembled
  };
}

function cloneState(state: InternalState): InternalState {
  return {
    ...state,
    activeSession:
      state.activeSession === undefined ? undefined : cloneActiveSession(state.activeSession),
    closedSessionIds: new Set(state.closedSessionIds)
  };
}

function clonePayload(payload: unknown): unknown | undefined {
  try {
    return structuredClone(payload);
  } catch {
    return undefined;
  }
}

function invalidState(
  state: InternalState,
  reason: SdcpAssemblyInvalidReason,
  normalizationErrorCode?: SdcpNormalizationErrorCode
): InternalState {
  const next = cloneState(state);
  next.phase = "invalid";
  next.invalid = {
    reason,
    ...(normalizationErrorCode !== undefined ? { normalizationErrorCode } : {})
  };
  return next;
}

function waitingPhase(session: ActiveSession): SdcpAssemblyPhase {
  return session.status === undefined ? "waiting_for_status" : "waiting_for_attributes";
}

function phaseForAssembled(session: ActiveSession, staleAfterMs: number): "ready" | "stale" {
  if (session.assembled === undefined || session.lastFreshnessEvaluationMs === undefined) {
    return "ready";
  }

  return session.lastFreshnessEvaluationMs - session.assembled.snapshotObservedAtMs >= staleAfterMs
    ? "stale"
    : "ready";
}

function toCurrentSnapshot(assembled: AssembledSnapshot): SdcpCurrentSnapshot {
  return {
    sessionId: assembled.sessionId,
    statusObservedAt: assembled.statusObservedAt,
    attributesObservedAt: assembled.attributesObservedAt,
    snapshot: cloneSnapshot(assembled.snapshot)
  };
}

function viewFor(state: InternalState): SdcpObservationAssemblyView {
  const base: SdcpObservationAssemblyView = {
    phase: state.phase,
    ...(state.staleAfterMs !== undefined ? { staleAfterMs: state.staleAfterMs } : {}),
    ...(state.activeSession !== undefined ? { activeSessionId: state.activeSession.id } : {}),
    ...(state.invalid !== undefined ? { invalid: { ...state.invalid } } : {})
  };

  if (state.phase === "ready" && state.activeSession?.assembled !== undefined) {
    return { ...base, currentSnapshot: toCurrentSnapshot(state.activeSession.assembled) };
  }

  if (state.phase === "stale" && state.activeSession?.assembled !== undefined) {
    return {
      ...base,
      retainedSnapshot: {
        ...toCurrentSnapshot(state.activeSession.assembled),
        retentionReason: "stale"
      }
    };
  }

  if (state.phase === "disconnected" && state.lastKnownSnapshot !== undefined) {
    return {
      ...base,
      retainedSnapshot: {
        ...toCurrentSnapshot(state.lastKnownSnapshot),
        retentionReason: "disconnected"
      }
    };
  }

  return base;
}

function routeSession(
  state: InternalState,
  sessionId: string
): "active" | "unknown_session" | "closed_session" {
  if (state.activeSession?.id === sessionId) {
    return "active";
  }

  return state.closedSessionIds.has(sessionId) ? "closed_session" : "unknown_session";
}

function assemble(state: InternalState, activeSession: ActiveSession): InternalState {
  if (activeSession.status === undefined || activeSession.attributes === undefined) {
    const next = cloneState(state);
    next.activeSession = activeSession;
    next.latestAcceptedMs = Math.max(
      state.latestAcceptedMs ?? activeSession.startedAtMs,
      activeSession.latestAcceptedMs
    );
    next.phase = waitingPhase(activeSession);
    next.invalid = undefined;
    return next;
  }

  const snapshotObservedAtMs = Math.max(
    activeSession.status.milliseconds,
    activeSession.attributes.milliseconds
  );
  const snapshotObservedAt = new Date(snapshotObservedAtMs).toISOString();

  try {
    const snapshot = normalizeSdcpSnapshot({
      localPrinterId: state.localPrinterId as string,
      observedAt: snapshotObservedAt,
      statusPayload: activeSession.status.payload,
      attributesPayload: activeSession.attributes.payload
    });
    const assembled: AssembledSnapshot = {
      sessionId: activeSession.id,
      statusObservedAt: activeSession.status.observedAt,
      attributesObservedAt: activeSession.attributes.observedAt,
      snapshotObservedAtMs,
      snapshot
    };
    const next = cloneState(state);
    next.activeSession = { ...activeSession, assembled };
    next.latestAcceptedMs = Math.max(
      state.latestAcceptedMs ?? activeSession.startedAtMs,
      activeSession.latestAcceptedMs
    );
    next.lastKnownSnapshot = assembled;
    next.phase = phaseForAssembled(next.activeSession, state.staleAfterMs as number);
    next.invalid = undefined;
    return next;
  } catch (error) {
    return invalidState(
      state,
      "normalization_failed",
      error instanceof SdcpNormalizationError ? error.code : undefined
    );
  }
}

function applySessionStarted(state: InternalState, event: Extract<SdcpObservationEvent, { type: "session_started" }>): {
  state: InternalState;
  disposition: SdcpObservationDisposition;
} {
  if (!validIdentifier(event.sessionId)) {
    return { state: invalidState(state, "invalid_session_id"), disposition: "invalid" };
  }

  const timestamp = parseTimestamp(event.observedAt);
  if (timestamp === undefined) {
    return { state: invalidState(state, "invalid_timestamp"), disposition: "invalid" };
  }

  if (state.closedSessionIds.has(event.sessionId)) {
    return { state, disposition: "closed_session" };
  }

  if (state.activeSession?.id === event.sessionId) {
    return { state, disposition: "duplicate" };
  }

  const activeClock = state.activeSession?.lastFreshnessEvaluationMs;
  const latestClock = Math.max(
    state.latestAcceptedMs ?? Number.NEGATIVE_INFINITY,
    activeClock ?? Number.NEGATIVE_INFINITY
  );
  if (timestamp.milliseconds < latestClock) {
    return { state: invalidState(state, "clock_regression"), disposition: "invalid" };
  }

  const next = cloneState(state);
  if (next.activeSession !== undefined) {
    next.closedSessionIds.add(next.activeSession.id);
  }
  next.activeSession = {
    id: event.sessionId,
    startedAt: timestamp.iso,
    startedAtMs: timestamp.milliseconds,
    latestAcceptedMs: timestamp.milliseconds,
    lastFreshnessEvaluationMs: undefined,
    status: undefined,
    attributes: undefined,
    assembled: undefined
  };
  next.latestAcceptedMs = timestamp.milliseconds;
  next.phase = "waiting_for_status";
  next.invalid = undefined;
  return { state: next, disposition: "accepted" };
}

function applyObservation(
  state: InternalState,
  event: Extract<
    SdcpObservationEvent,
    { type: "status_observed" | "attributes_observed" }
  >
): { state: InternalState; disposition: SdcpObservationDisposition } {
  if (!validIdentifier(event.sessionId)) {
    return { state: invalidState(state, "invalid_session_id"), disposition: "invalid" };
  }

  const timestamp = parseTimestamp(event.observedAt);
  if (timestamp === undefined) {
    return { state: invalidState(state, "invalid_timestamp"), disposition: "invalid" };
  }

  const routing = routeSession(state, event.sessionId);
  if (routing !== "active") {
    return { state, disposition: routing };
  }

  const activeSession = state.activeSession as ActiveSession;
  const previous = event.type === "status_observed" ? activeSession.status : activeSession.attributes;
  if (timestamp.milliseconds < activeSession.startedAtMs || timestamp.milliseconds < (previous?.milliseconds ?? 0)) {
    return { state, disposition: "older" };
  }
  if (timestamp.milliseconds === previous?.milliseconds) {
    return { state, disposition: "duplicate" };
  }

  const payload = clonePayload(event.payload);
  if (payload === undefined && event.payload !== undefined) {
    return { state: invalidState(state, "invalid_payload"), disposition: "invalid" };
  }

  const nextSession = cloneActiveSession(activeSession);
  const observation: Observation = {
    observedAt: timestamp.iso,
    milliseconds: timestamp.milliseconds,
    payload
  };
  if (event.type === "status_observed") {
    nextSession.status = observation;
  } else {
    nextSession.attributes = observation;
  }
  nextSession.latestAcceptedMs = Math.max(nextSession.latestAcceptedMs, timestamp.milliseconds);
  if (
    nextSession.lastFreshnessEvaluationMs !== undefined &&
    timestamp.milliseconds > nextSession.lastFreshnessEvaluationMs
  ) {
    nextSession.lastFreshnessEvaluationMs = undefined;
  }

  const assembledState = assemble(state, nextSession);
  return {
    state: assembledState,
    disposition: assembledState.phase === "invalid" ? "invalid" : "accepted"
  };
}

function applyDisconnect(state: InternalState, event: Extract<SdcpObservationEvent, { type: "disconnected" }>): {
  state: InternalState;
  disposition: SdcpObservationDisposition;
} {
  if (!validIdentifier(event.sessionId)) {
    return { state: invalidState(state, "invalid_session_id"), disposition: "invalid" };
  }

  const timestamp = parseTimestamp(event.observedAt);
  if (timestamp === undefined) {
    return { state: invalidState(state, "invalid_timestamp"), disposition: "invalid" };
  }

  const routing = routeSession(state, event.sessionId);
  if (routing !== "active") {
    return { state, disposition: routing };
  }

  const activeSession = state.activeSession as ActiveSession;
  if (timestamp.milliseconds < activeSession.latestAcceptedMs) {
    return { state, disposition: "older" };
  }
  if (
    activeSession.lastFreshnessEvaluationMs !== undefined &&
    timestamp.milliseconds < activeSession.lastFreshnessEvaluationMs
  ) {
    return { state: invalidState(state, "clock_regression"), disposition: "invalid" };
  }

  const next = cloneState(state);
  next.closedSessionIds.add(event.sessionId);
  next.activeSession = undefined;
  next.latestAcceptedMs = Math.max(state.latestAcceptedMs ?? timestamp.milliseconds, timestamp.milliseconds);
  next.phase = "disconnected";
  next.invalid = undefined;
  return { state: next, disposition: "accepted" };
}

function applyFreshnessEvaluation(
  state: InternalState,
  event: Extract<SdcpObservationEvent, { type: "freshness_evaluated" }>
): { state: InternalState; disposition: SdcpObservationDisposition } {
  if (!validIdentifier(event.sessionId)) {
    return { state: invalidState(state, "invalid_session_id"), disposition: "invalid" };
  }

  const timestamp = parseTimestamp(event.evaluatedAt);
  if (timestamp === undefined) {
    return { state: invalidState(state, "invalid_timestamp"), disposition: "invalid" };
  }

  const routing = routeSession(state, event.sessionId);
  if (routing !== "active") {
    return { state, disposition: routing };
  }

  const activeSession = state.activeSession as ActiveSession;
  if (timestamp.milliseconds === activeSession.lastFreshnessEvaluationMs) {
    return { state, disposition: "duplicate" };
  }
  if (
    timestamp.milliseconds < activeSession.latestAcceptedMs ||
    (activeSession.lastFreshnessEvaluationMs !== undefined &&
      timestamp.milliseconds < activeSession.lastFreshnessEvaluationMs)
  ) {
    return { state: invalidState(state, "clock_regression"), disposition: "invalid" };
  }

  const next = cloneState(state);
  const nextSession = cloneActiveSession(activeSession);
  nextSession.lastFreshnessEvaluationMs = timestamp.milliseconds;
  next.activeSession = nextSession;
  next.phase =
    nextSession.assembled === undefined
      ? waitingPhase(nextSession)
      : phaseForAssembled(nextSession, state.staleAfterMs as number);
  next.invalid = undefined;
  return { state: next, disposition: "accepted" };
}

class InternalAssembler implements SdcpObservationAssembler {
  readonly kind = "sdcp-observation-assembler" as const;
  readonly #state: InternalState;

  constructor(state: InternalState) {
    this.#state = state;
  }

  apply(event: SdcpObservationEvent): SdcpObservationTransition {
    if (!this.#state.configurationValid) {
      return { assembler: this, disposition: "invalid" };
    }

    let transition: { state: InternalState; disposition: SdcpObservationDisposition };
    switch (event.type) {
      case "session_started":
        transition = applySessionStarted(this.#state, event);
        break;
      case "status_observed":
      case "attributes_observed":
        transition = applyObservation(this.#state, event);
        break;
      case "disconnected":
        transition = applyDisconnect(this.#state, event);
        break;
      case "freshness_evaluated":
        transition = applyFreshnessEvaluation(this.#state, event);
        break;
    }

    return {
      assembler: transition.state === this.#state ? this : new InternalAssembler(transition.state),
      disposition: transition.disposition
    };
  }

  view(): SdcpObservationAssemblyView {
    return viewFor(this.#state);
  }
}

function internalAssembler(assembler: SdcpObservationAssembler): InternalAssembler {
  if (!(assembler instanceof InternalAssembler)) {
    throw new TypeError("Assembler must be created by createSdcpObservationAssembler");
  }

  return assembler;
}

export function createSdcpObservationAssembler(input: {
  localPrinterId: string;
  staleAfterMs: number;
}): SdcpObservationAssembler {
  const localPrinterIdValid = validIdentifier(input.localPrinterId);
  const staleAfterMsValid =
    typeof input.staleAfterMs === "number" && Number.isFinite(input.staleAfterMs) && input.staleAfterMs > 0;
  const invalid: SdcpAssemblyInvalidState | undefined = !localPrinterIdValid
    ? { reason: "invalid_local_printer_id" }
    : !staleAfterMsValid
      ? { reason: "invalid_stale_threshold" }
      : undefined;

  return new InternalAssembler({
    localPrinterId: localPrinterIdValid ? input.localPrinterId : undefined,
    staleAfterMs: staleAfterMsValid ? input.staleAfterMs : undefined,
    configurationValid: invalid === undefined,
    phase: invalid === undefined ? "disconnected" : "invalid",
    activeSession: undefined,
    closedSessionIds: new Set(),
    latestAcceptedMs: undefined,
    lastKnownSnapshot: undefined,
    invalid
  });
}

export function applySdcpObservation(
  assembler: SdcpObservationAssembler,
  event: SdcpObservationEvent
): SdcpObservationTransition {
  return internalAssembler(assembler).apply(event);
}

export function getSdcpObservationView(
  assembler: SdcpObservationAssembler
): SdcpObservationAssemblyView {
  return internalAssembler(assembler).view();
}
