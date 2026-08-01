import { randomUUID } from "node:crypto";
import WebSocket, { type ClientOptions } from "ws";
import type { DashboardSource, DashboardSourceView } from "../shared/dashboard-source.js";
import {
  createSdcpDashboardSource,
  disconnectSdcpDashboardSource,
  evaluateSdcpDashboardFreshness,
  getDashboardSourceView,
  observeSdcpDashboardSource
} from "./dashboard-source.js";
import {
  resolveAuthorizedSdcpActivationForTransport,
  type AuthorizedSdcpActivation
} from "./source-authorization.js";

const DEFAULT_MAX_FRAME_BYTES = 64 * 1024;
const DEFAULT_MAX_DECODED_MESSAGE_BYTES = 32 * 1024;
const DEFAULT_CONNECTION_TIMEOUT_MS = 5_000;
const SUPPORTED_PATH = "/websocket";

export type SdcpWebSocketTransportPhase =
  | "connecting"
  | "waiting"
  | "ready"
  | "stale"
  | "reconnecting"
  | "disconnected"
  | "stopped"
  | "invalid";

export type SdcpWebSocketTransportConnectionState =
  | "connecting"
  | "connected"
  | "disconnected"
  | "stopped";

export type SdcpInboundDisposition =
  | "status"
  | "attributes"
  | "ignored_forbidden_topic"
  | "ignored_unknown_topic"
  | "ignored_heartbeat"
  | "rejected_malformed_json"
  | "rejected_oversized_message"
  | "rejected_binary_frame"
  | "rejected_normalization";

export type SdcpWebSocketTransportIssue =
  | "connection_failed"
  | "connection_closed"
  | "attempt_limit_reached"
  | "clock_invalid"
  | "session_id_invalid"
  | "message_invalid"
  | "normalization_failed";

export type SdcpWebSocketConfigurationErrorCode =
  | "invalid_local_printer_id"
  | "malformed_endpoint"
  | "unsupported_scheme"
  | "endpoint_credentials_forbidden"
  | "endpoint_fragment_forbidden"
  | "endpoint_query_forbidden"
  | "literal_loopback_required"
  | "explicit_port_required"
  | "unsupported_path"
  | "invalid_stale_threshold"
  | "invalid_reconnect_policy"
  | "invalid_limits";

export interface SdcpScheduledTask {
  cancel(): void;
}

export interface SdcpTransportScheduler {
  schedule(delayMs: number, task: () => void): SdcpScheduledTask;
}

export interface SdcpReconnectPolicy {
  attemptLimit: number;
  baseDelayMs: number;
  maximumDelayMs: number;
  resetAfterStableMs: number;
}

export interface SdcpWebSocketLimits {
  maxFrameBytes?: number;
  maxDecodedMessageBytes?: number;
  connectionTimeoutMs?: number;
}

interface SdcpWebSocketTransportBaseInput {
  localPrinterId: string;
  staleAfterMs: number;
  reconnect: SdcpReconnectPolicy;
  limits?: SdcpWebSocketLimits;
  scheduler?: SdcpTransportScheduler;
  clock?: () => number;
  sessionIdFactory?: () => string;
  jitter?: () => number;
  connector?: SdcpWebSocketConnector;
}

export interface SyntheticLoopbackSdcpWebSocketTransportInput extends SdcpWebSocketTransportBaseInput {
  endpoint: string;
}

export interface AuthorizedSdcpWebSocketTransportInput extends Omit<
  SdcpWebSocketTransportBaseInput,
  "localPrinterId"
> {
  activation: AuthorizedSdcpActivation;
}

export interface SdcpWebSocketConnector {
  connect(endpoint: string, options: ClientOptions): WebSocket;
}

export interface SdcpWebSocketTransportView {
  phase: SdcpWebSocketTransportPhase;
  connectionState: SdcpWebSocketTransportConnectionState;
  reconnectAttempt: number;
  dashboardSourceView: DashboardSourceView;
  lastInboundDisposition?: SdcpInboundDisposition;
  issue?: SdcpWebSocketTransportIssue;
}

export interface SdcpWebSocketTransport {
  readonly kind: "sdcp-websocket-transport";
  start(): void;
  stop(): Promise<void>;
  view(): SdcpWebSocketTransportView;
}

interface ValidatedLimits {
  maxFrameBytes: number;
  maxDecodedMessageBytes: number;
  connectionTimeoutMs: number;
}

type Lifecycle =
  | "disconnected"
  | "connecting"
  | "reconnecting"
  | "connected"
  | "stopped"
  | "invalid";

interface TransportState {
  readonly endpoint: string;
  readonly staleAfterMs: number;
  readonly reconnect: SdcpReconnectPolicy;
  readonly limits: ValidatedLimits;
  readonly scheduler: SdcpTransportScheduler;
  readonly clock: () => number;
  readonly sessionIdFactory: () => string;
  readonly jitter: () => number;
  readonly connector: SdcpWebSocketConnector;
  readonly usedSessionIds: Set<string>;
  source: DashboardSource;
  lifecycle: Lifecycle;
  started: boolean;
  stopped: boolean;
  generation: number;
  socket: WebSocket | undefined;
  activeSessionId: string | undefined;
  reconnectAttempt: number;
  reconnectTask: SdcpScheduledTask | undefined;
  stableTask: SdcpScheduledTask | undefined;
  freshnessTask: SdcpScheduledTask | undefined;
  lastInboundDisposition: SdcpInboundDisposition | undefined;
  issue: SdcpWebSocketTransportIssue | undefined;
  stopPromise: Promise<void> | undefined;
}

export class SdcpWebSocketTransportConfigurationError extends TypeError {
  readonly code: SdcpWebSocketConfigurationErrorCode;

  constructor(code: SdcpWebSocketConfigurationErrorCode) {
    super(`SDCP WebSocket transport configuration rejected: ${code}`);
    this.name = "SdcpWebSocketTransportConfigurationError";
    this.code = code;
  }
}

function configurationError(code: SdcpWebSocketConfigurationErrorCode): never {
  throw new SdcpWebSocketTransportConfigurationError(code);
}

function positiveFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function parseEndpoint(input: unknown): URL {
  if (typeof input !== "string" || input === "" || input !== input.trim()) {
    return configurationError("malformed_endpoint");
  }

  let endpoint: URL;
  try {
    endpoint = new URL(input);
  } catch {
    return configurationError("malformed_endpoint");
  }

  if (endpoint.protocol !== "ws:") {
    return configurationError("unsupported_scheme");
  }
  if (endpoint.username !== "" || endpoint.password !== "") {
    return configurationError("endpoint_credentials_forbidden");
  }
  if (input.includes("#") || endpoint.hash !== "") {
    return configurationError("endpoint_fragment_forbidden");
  }
  if (input.includes("?") || endpoint.search !== "") {
    return configurationError("endpoint_query_forbidden");
  }
  if (endpoint.port === "") {
    return configurationError("explicit_port_required");
  }
  const port = Number(endpoint.port);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    return configurationError("malformed_endpoint");
  }
  if (endpoint.pathname !== SUPPORTED_PATH) {
    return configurationError("unsupported_path");
  }

  return endpoint;
}

function validateSyntheticLoopbackEndpoint(input: unknown): string {
  const endpoint = parseEndpoint(input);
  if (endpoint.hostname !== "127.0.0.1") {
    return configurationError("literal_loopback_required");
  }
  const canonical = `ws://127.0.0.1:${endpoint.port}${SUPPORTED_PATH}`;
  if (input !== canonical) {
    return configurationError("malformed_endpoint");
  }
  return canonical;
}

function validateAuthorizedEndpoint(input: string): string {
  const endpoint = parseEndpoint(input);
  const match = /^(10|172|192)\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/u.exec(endpoint.hostname);
  if (match === null || endpoint.port !== "3030") return configurationError("malformed_endpoint");
  const first = Number(match[1]);
  const second = Number(match[2]);
  const fourth = Number(match[4]);
  const privateAddress = first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
  if (!privateAddress || fourth === 0 || fourth === 255) {
    return configurationError("malformed_endpoint");
  }
  const canonical = `ws://${endpoint.hostname}:3030${SUPPORTED_PATH}`;
  if (input !== canonical) return configurationError("malformed_endpoint");
  return canonical;
}

function validateReconnectPolicy(policy: SdcpReconnectPolicy): SdcpReconnectPolicy {
  if (
    !Number.isInteger(policy.attemptLimit) ||
    policy.attemptLimit < 0 ||
    !positiveFinite(policy.baseDelayMs) ||
    !positiveFinite(policy.maximumDelayMs) ||
    policy.maximumDelayMs < policy.baseDelayMs ||
    !positiveFinite(policy.resetAfterStableMs)
  ) {
    return configurationError("invalid_reconnect_policy");
  }

  return Object.freeze({ ...policy });
}

function validateLimits(limits: SdcpWebSocketLimits | undefined): ValidatedLimits {
  const maxFrameBytes = limits?.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES;
  const maxDecodedMessageBytes =
    limits?.maxDecodedMessageBytes ?? DEFAULT_MAX_DECODED_MESSAGE_BYTES;
  const connectionTimeoutMs = limits?.connectionTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUT_MS;
  if (
    !Number.isSafeInteger(maxFrameBytes) ||
    maxFrameBytes <= 0 ||
    !Number.isSafeInteger(maxDecodedMessageBytes) ||
    maxDecodedMessageBytes <= 0 ||
    maxDecodedMessageBytes > maxFrameBytes ||
    !positiveFinite(connectionTimeoutMs)
  ) {
    return configurationError("invalid_limits");
  }
  return Object.freeze({ maxFrameBytes, maxDecodedMessageBytes, connectionTimeoutMs });
}

function defaultScheduler(): SdcpTransportScheduler {
  return {
    schedule(delayMs, task) {
      const timeout = setTimeout(task, delayMs);
      timeout.unref();
      return { cancel: () => clearTimeout(timeout) };
    }
  };
}

function defaultConnector(): SdcpWebSocketConnector {
  return {
    connect(endpoint, options) {
      return new WebSocket(endpoint, options);
    }
  };
}

function nowIso(state: TransportState): string | undefined {
  const milliseconds = state.clock();
  if (!Number.isFinite(milliseconds)) return undefined;
  try {
    return new Date(milliseconds).toISOString();
  } catch {
    return undefined;
  }
}

function cancelTask(task: SdcpScheduledTask | undefined): void {
  task?.cancel();
}

function rawDataBuffer(data: WebSocket.RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function topicKind(topic: unknown): "status" | "attributes" | "forbidden" | "unknown" {
  if (typeof topic !== "string") return "unknown";
  if (/^sdcp\/status\/[^/]+$/u.test(topic)) return "status";
  if (/^sdcp\/attributes\/[^/]+$/u.test(topic)) return "attributes";
  if (/^sdcp\/(?:response|request|command|notice|error)(?:\/|$)/u.test(topic)) {
    return "forbidden";
  }
  return "unknown";
}

function boundedJitter(source: () => number): number {
  const value = source();
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5;
}

function reconnectDelay(state: TransportState, attempt: number): number {
  const exponent = Math.min(52, attempt - 1);
  const uncapped = state.reconnect.baseDelayMs * 2 ** exponent;
  const capped = Math.min(state.reconnect.maximumDelayMs, uncapped);
  return Math.round(capped * (0.5 + boundedJitter(state.jitter) * 0.5));
}

function dashboardPhase(view: DashboardSourceView): "waiting" | "ready" | "stale" | "invalid" {
  if (view.phase === "ready") return "ready";
  if (view.phase === "stale") return "stale";
  if (view.phase === "invalid") return "invalid";
  return "waiting";
}

function transportView(state: TransportState): SdcpWebSocketTransportView {
  const sourceView = getDashboardSourceView(state.source);
  const phase: SdcpWebSocketTransportPhase =
    state.lifecycle === "stopped"
      ? "stopped"
      : state.lifecycle === "connecting"
        ? "connecting"
        : state.lifecycle === "reconnecting"
          ? "reconnecting"
          : state.lifecycle === "invalid"
            ? "invalid"
            : state.lifecycle === "connected"
              ? dashboardPhase(sourceView)
              : "disconnected";
  const connectionState: SdcpWebSocketTransportConnectionState =
    state.lifecycle === "stopped"
      ? "stopped"
      : state.lifecycle === "connecting" || state.lifecycle === "reconnecting"
        ? "connecting"
        : state.lifecycle === "connected" ||
            (state.lifecycle === "invalid" && state.socket?.readyState === WebSocket.OPEN)
          ? "connected"
          : "disconnected";

  return {
    phase,
    connectionState,
    reconnectAttempt: state.reconnectAttempt,
    dashboardSourceView: sourceView,
    ...(state.lastInboundDisposition !== undefined
      ? { lastInboundDisposition: state.lastInboundDisposition }
      : {}),
    ...(state.issue !== undefined ? { issue: state.issue } : {})
  };
}

function setInvalidMessage(
  state: TransportState,
  disposition: SdcpInboundDisposition,
  issue: SdcpWebSocketTransportIssue = "message_invalid"
): void {
  state.lastInboundDisposition = disposition;
  state.issue = issue;
  state.lifecycle = "invalid";
}

function scheduleFreshness(state: TransportState, generation: number, sessionId: string): void {
  cancelTask(state.freshnessTask);
  state.freshnessTask = state.scheduler.schedule(state.staleAfterMs, () => {
    state.freshnessTask = undefined;
    if (
      state.stopped ||
      state.generation !== generation ||
      state.activeSessionId !== sessionId ||
      state.socket?.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    const evaluatedAt = nowIso(state);
    if (evaluatedAt === undefined) {
      state.lifecycle = "invalid";
      state.issue = "clock_invalid";
      return;
    }
    const transition = evaluateSdcpDashboardFreshness(state.source, { sessionId, evaluatedAt });
    state.source = transition.source;
    if (transition.disposition === "invalid") {
      state.lifecycle = "invalid";
      state.issue = "clock_invalid";
    }
  });
}

function processMessage(
  state: TransportState,
  generation: number,
  data: WebSocket.RawData,
  isBinary: boolean
): void {
  if (state.stopped || state.generation !== generation || state.activeSessionId === undefined) {
    return;
  }
  if (isBinary) {
    setInvalidMessage(state, "rejected_binary_frame");
    return;
  }

  const bytes = rawDataBuffer(data);
  if (bytes.byteLength > state.limits.maxDecodedMessageBytes) {
    setInvalidMessage(state, "rejected_oversized_message");
    return;
  }
  const text = bytes.toString("utf8");
  if (Buffer.byteLength(text, "utf8") > state.limits.maxDecodedMessageBytes) {
    setInvalidMessage(state, "rejected_oversized_message");
    return;
  }
  if (text === "ping" || text === "pong") {
    state.lastInboundDisposition = "ignored_heartbeat";
    return;
  }

  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    setInvalidMessage(state, "rejected_malformed_json");
    return;
  }

  const kind = topicKind(isRecord(message) ? message.Topic : undefined);
  if (kind === "forbidden") {
    state.lastInboundDisposition = "ignored_forbidden_topic";
    return;
  }
  if (kind === "unknown") {
    state.lastInboundDisposition = "ignored_unknown_topic";
    return;
  }

  const observedAt = nowIso(state);
  if (observedAt === undefined) {
    state.lifecycle = "invalid";
    state.issue = "clock_invalid";
    return;
  }
  const sessionId = state.activeSessionId;
  const transition = observeSdcpDashboardSource(state.source, {
    type: kind === "status" ? "status_observed" : "attributes_observed",
    sessionId,
    observedAt,
    payload: message
  });
  state.source = transition.source;
  state.lastInboundDisposition = kind;
  if (transition.disposition === "invalid") {
    state.lifecycle = "invalid";
    state.lastInboundDisposition = "rejected_normalization";
    state.issue = "normalization_failed";
    return;
  }

  state.lifecycle = "connected";
  state.issue = undefined;
  if (transition.disposition === "accepted") {
    scheduleFreshness(state, generation, sessionId);
  }
}

function disconnectActiveSession(state: TransportState): void {
  const sessionId = state.activeSessionId;
  state.activeSessionId = undefined;
  if (sessionId === undefined) return;
  const observedAt = nowIso(state);
  if (observedAt === undefined) {
    state.issue = "clock_invalid";
    return;
  }
  state.source = disconnectSdcpDashboardSource(state.source, { sessionId, observedAt }).source;
}

function scheduleReconnect(state: TransportState, issue: "connection_failed" | "connection_closed"): void {
  if (state.stopped || state.reconnectTask !== undefined || state.socket !== undefined) return;
  state.issue = issue;
  if (state.reconnectAttempt >= state.reconnect.attemptLimit) {
    state.lifecycle = "disconnected";
    state.issue = "attempt_limit_reached";
    return;
  }

  const attempt = state.reconnectAttempt + 1;
  state.reconnectAttempt = attempt;
  state.lifecycle = "reconnecting";
  state.reconnectTask = state.scheduler.schedule(reconnectDelay(state, attempt), () => {
    state.reconnectTask = undefined;
    connect(state, true);
  });
}

function connect(state: TransportState, reconnecting: boolean): void {
  if (state.stopped || state.socket !== undefined || state.reconnectTask !== undefined) return;
  state.lifecycle = reconnecting ? "reconnecting" : "connecting";
  state.generation += 1;
  const generation = state.generation;

  let socket: WebSocket;
  try {
    socket = state.connector.connect(state.endpoint, {
      followRedirects: false,
      handshakeTimeout: state.limits.connectionTimeoutMs,
      maxPayload: state.limits.maxFrameBytes,
      perMessageDeflate: false,
      skipUTF8Validation: false,
      autoPong: true
    });
  } catch {
    state.lifecycle = "disconnected";
    scheduleReconnect(state, "connection_failed");
    return;
  }

  state.socket = socket;
  let opened = false;
  let suppressReconnect = false;

  socket.on("open", () => {
    if (state.stopped || state.generation !== generation || state.socket !== socket) {
      socket.terminate();
      return;
    }
    const observedAt = nowIso(state);
    const sessionId = state.sessionIdFactory();
    if (
      observedAt === undefined ||
      typeof sessionId !== "string" ||
      sessionId === "" ||
      sessionId !== sessionId.trim() ||
      state.usedSessionIds.has(sessionId)
    ) {
      state.lifecycle = "invalid";
      state.issue = observedAt === undefined ? "clock_invalid" : "session_id_invalid";
      suppressReconnect = true;
      socket.terminate();
      return;
    }

    opened = true;
    state.usedSessionIds.add(sessionId);
    state.activeSessionId = sessionId;
    const transition = observeSdcpDashboardSource(state.source, {
      type: "session_started",
      sessionId,
      observedAt
    });
    state.source = transition.source;
    if (transition.disposition !== "accepted") {
      state.lifecycle = "invalid";
      state.issue = "session_id_invalid";
      suppressReconnect = true;
      socket.terminate();
      return;
    }

    state.lifecycle = "connected";
    state.issue = undefined;
    cancelTask(state.stableTask);
    state.stableTask = state.scheduler.schedule(state.reconnect.resetAfterStableMs, () => {
      state.stableTask = undefined;
      if (
        !state.stopped &&
        state.generation === generation &&
        state.socket?.readyState === WebSocket.OPEN
      ) {
        state.reconnectAttempt = 0;
      }
    });
  });

  socket.on("message", (data, isBinary) => processMessage(state, generation, data, isBinary));

  socket.on("error", (error: Error & { code?: string }) => {
    if (state.stopped || state.generation !== generation || state.socket !== socket) return;
    state.issue =
      error.code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH" ? "message_invalid" : "connection_failed";
    if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
  });

  socket.on("unexpected-response", (_request, response) => {
    response.resume();
    if (state.stopped || state.generation !== generation || state.socket !== socket) return;
    state.issue = "connection_failed";
    socket.terminate();
  });

  socket.on("close", () => {
    if (state.generation !== generation || state.socket !== socket) return;
    state.socket = undefined;
    cancelTask(state.stableTask);
    cancelTask(state.freshnessTask);
    state.stableTask = undefined;
    state.freshnessTask = undefined;
    if (opened) disconnectActiveSession(state);
    if (state.stopped) {
      state.lifecycle = "stopped";
      return;
    }
    if (suppressReconnect) {
      state.lifecycle = "invalid";
      return;
    }
    scheduleReconnect(state, opened ? "connection_closed" : "connection_failed");
  });
}

class InternalSdcpWebSocketTransport implements SdcpWebSocketTransport {
  readonly kind = "sdcp-websocket-transport" as const;
  readonly #state: TransportState;

  constructor(state: TransportState) {
    this.#state = state;
    Object.freeze(this);
  }

  start(): void {
    if (this.#state.stopped) {
      throw new Error("A stopped SDCP WebSocket transport cannot be restarted");
    }
    if (this.#state.started) return;
    this.#state.started = true;
    connect(this.#state, false);
  }

  stop(): Promise<void> {
    if (this.#state.stopPromise !== undefined) return this.#state.stopPromise;
    this.#state.stopPromise = this.#stopOnce();
    return this.#state.stopPromise;
  }

  view(): SdcpWebSocketTransportView {
    return transportView(this.#state);
  }

  async #stopOnce(): Promise<void> {
    this.#state.stopped = true;
    this.#state.lifecycle = "stopped";
    cancelTask(this.#state.reconnectTask);
    cancelTask(this.#state.stableTask);
    cancelTask(this.#state.freshnessTask);
    this.#state.reconnectTask = undefined;
    this.#state.stableTask = undefined;
    this.#state.freshnessTask = undefined;
    disconnectActiveSession(this.#state);

    const socket = this.#state.socket;
    if (socket === undefined || socket.readyState === WebSocket.CLOSED) {
      this.#state.socket = undefined;
      return;
    }
    await new Promise<void>((resolve) => {
      socket.once("close", resolve);
      socket.terminate();
    });
    this.#state.socket = undefined;
  }
}

function createTransport(
  input: SdcpWebSocketTransportBaseInput,
  endpoint: string
): SdcpWebSocketTransport {
  if (
    typeof input.localPrinterId !== "string" ||
    input.localPrinterId === "" ||
    input.localPrinterId !== input.localPrinterId.trim()
  ) {
    return configurationError("invalid_local_printer_id");
  }
  if (!positiveFinite(input.staleAfterMs)) {
    return configurationError("invalid_stale_threshold");
  }

  const state: TransportState = {
    endpoint,
    staleAfterMs: input.staleAfterMs,
    reconnect: validateReconnectPolicy(input.reconnect),
    limits: validateLimits(input.limits),
    scheduler: input.scheduler ?? defaultScheduler(),
    clock: input.clock ?? Date.now,
    sessionIdFactory: input.sessionIdFactory ?? randomUUID,
    jitter: input.jitter ?? Math.random,
    connector: input.connector ?? defaultConnector(),
    usedSessionIds: new Set(),
    source: createSdcpDashboardSource({
      localPrinterId: input.localPrinterId,
      staleAfterMs: input.staleAfterMs
    }),
    lifecycle: "disconnected",
    started: false,
    stopped: false,
    generation: 0,
    socket: undefined,
    activeSessionId: undefined,
    reconnectAttempt: 0,
    reconnectTask: undefined,
    stableTask: undefined,
    freshnessTask: undefined,
    lastInboundDisposition: undefined,
    issue: undefined,
    stopPromise: undefined
  };
  return new InternalSdcpWebSocketTransport(state);
}

export function createSyntheticLoopbackSdcpWebSocketTransport(
  input: SyntheticLoopbackSdcpWebSocketTransportInput
): SdcpWebSocketTransport {
  return createTransport(input, validateSyntheticLoopbackEndpoint(input.endpoint));
}

export function createAuthorizedSdcpWebSocketTransport(
  input: AuthorizedSdcpWebSocketTransportInput
): SdcpWebSocketTransport {
  const authorized = resolveAuthorizedSdcpActivationForTransport(input.activation);
  return createTransport(
    { ...input, localPrinterId: authorized.localPrinterId },
    validateAuthorizedEndpoint(authorized.endpoint)
  );
}
