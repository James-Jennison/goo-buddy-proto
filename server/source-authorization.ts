import { createHash } from "node:crypto";
import type {
  DurableSourceAuthorizationEvidenceV1,
  SdcpOwnerConfirmationPreview,
  SdcpSourceConfigurationV1,
  SourceApprovalStatus,
  SourceAuthorization,
  SourceAuthorizationPhase,
  SourceAuthorizationRejectionReason,
  SourceAuthorizationTransition,
  SourceAuthorizationView,
  SourceBootEligibilityDecision,
  SourceConfirmationInput,
  SourceConfirmationRequest,
  SourceQuarantineReason
} from "../shared/source-authorization.js";

const CONFIGURATION_SCHEMA_VERSION = 1;
const AUTHORIZATION_DIGEST_VERSION = 1;
const OWNER_PREVIEW_VERSION = 1;
const DURABLE_EVIDENCE_VERSION = 1;
const DRIVER_ID = "elegoo.sdcp-v3";
const ENDPOINT_SCHEME = "ws";
const ENDPOINT_PORT = 3030;
const ENDPOINT_PATH = "/websocket";
const MAX_CONFIRMATION_WINDOW_MS = 10 * 60 * 1_000;
const LOCAL_PRINTER_ID_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/u;
const CONFIRMATION_ID_PATTERN = /^[A-Za-z0-9._~-]{16,128}$/u;
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;

const CONFIGURATION_KEYS = new Set([
  "displayLabel",
  "driverId",
  "endpoint",
  "localPrinterId",
  "readOnly",
  "revision",
  "schemaVersion"
]);
const ENDPOINT_KEYS = new Set(["ipv4Address", "path", "port", "scheme"]);
const CONFIRMATION_REQUEST_KEYS = new Set(["confirmationId", "expiresAt", "requestedAt"]);
const CONFIRMATION_INPUT_KEYS = new Set([
  "authorizationDigest",
  "confirmationId",
  "confirmedAt",
  "configurationRevision",
  "localPrinterId"
]);
const DURABLE_EVIDENCE_KEYS = new Set([
  "authorizationDigest",
  "configurationRevision",
  "evidenceVersion",
  "localPrinterId"
]);
const FORBIDDEN_FIELD_NAMES = new Set([
  "accesscode",
  "authorization",
  "capabilities",
  "command",
  "commandcapability",
  "commandcapabilities",
  "credential",
  "credentials",
  "discoverypayload",
  "gcode",
  "hostname",
  "mac",
  "macaddress",
  "mainboardid",
  "model",
  "password",
  "token",
  "url",
  "username"
]);
const AUTHORIZATION_REJECTION_REASONS = new Set<SourceAuthorizationRejectionReason>([
  "configuration_not_an_object",
  "unknown_configuration_field",
  "forbidden_configuration_field",
  "multiple_printers_forbidden",
  "invalid_schema_version",
  "invalid_revision",
  "invalid_local_printer_id",
  "invalid_display_label",
  "invalid_driver",
  "endpoint_not_an_object",
  "unknown_endpoint_field",
  "invalid_scheme",
  "malformed_ipv4_address",
  "ipv4_mapped_address_forbidden",
  "unspecified_address_forbidden",
  "loopback_address_forbidden",
  "link_local_address_forbidden",
  "multicast_address_forbidden",
  "broadcast_address_forbidden",
  "documentation_address_forbidden",
  "reserved_address_forbidden",
  "public_address_forbidden",
  "invalid_port",
  "invalid_path",
  "read_only_required",
  "illegal_transition",
  "stale_revision",
  "invalid_confirmation_id",
  "invalid_confirmation_timestamp",
  "invalid_confirmation_window",
  "unknown_confirmation_field",
  "confirmation_id_replayed",
  "cross_printer_confirmation",
  "confirmation_id_mismatch",
  "authorization_digest_mismatch",
  "confirmation_before_request",
  "confirmation_expired",
  "approval_integrity_failure",
  "invalid_quarantine_reason"
]);

interface ParsedTimestamp {
  readonly iso: string;
  readonly milliseconds: number;
}

interface PendingConfirmation {
  readonly confirmationId: string;
  readonly requestedAt: string;
  readonly requestedAtMs: number;
  readonly expiresAt: string;
  readonly expiresAtMs: number;
  readonly authorizationDigest: string;
}

interface Approval {
  readonly authorizationDigest: string;
  readonly confirmedAt: string;
  readonly configurationRevision: number;
}

export interface PersistedSourceAuthorizationV1 {
  readonly persistenceVersion: 1;
  readonly phase: SourceAuthorizationPhase;
  readonly configuration?: SdcpSourceConfigurationV1;
  readonly pending?: {
    readonly confirmationId: string;
    readonly requestedAt: string;
    readonly expiresAt: string;
    readonly authorizationDigest: string;
  };
  readonly approval?: {
    readonly authorizationDigest: string;
    readonly confirmedAt: string;
    readonly configurationRevision: number;
  };
  readonly consumedConfirmationIds: readonly string[];
  readonly rejectionReason?: SourceAuthorizationRejectionReason;
  readonly quarantineReason?: SourceQuarantineReason;
}

export interface AuthorizedSdcpActivation {
  readonly kind: "authorized-sdcp-activation";
}

export type AuthorizedSdcpActivationResult =
  | { readonly accepted: true; readonly activation: AuthorizedSdcpActivation }
  | { readonly accepted: false; readonly reason: "source_not_boot_eligible" };

interface InternalAuthorizationState {
  readonly phase: SourceAuthorizationPhase;
  readonly configuration: SdcpSourceConfigurationV1 | undefined;
  readonly pending: PendingConfirmation | undefined;
  readonly approval: Approval | undefined;
  readonly consumedConfirmationIds: ReadonlySet<string>;
  readonly rejectionReason: SourceAuthorizationRejectionReason | undefined;
  readonly quarantineReason: SourceQuarantineReason | undefined;
}

interface ValidationAccepted {
  readonly accepted: true;
  readonly configuration: SdcpSourceConfigurationV1;
}

interface ValidationRejected {
  readonly accepted: false;
  readonly reason: SourceAuthorizationRejectionReason;
}

type ValidationResult = ValidationAccepted | ValidationRejected;

const authorizationStates = new WeakMap<InternalSourceAuthorization, InternalAuthorizationState>();
const activationStates = new WeakMap<
  InternalAuthorizedSdcpActivation,
  { readonly localPrinterId: string; readonly endpoint: string }
>();

class InternalSourceAuthorization implements SourceAuthorization {
  readonly kind = "source-authorization" as const;

  constructor(state: InternalAuthorizationState) {
    authorizationStates.set(this, state);
    Object.freeze(this);
  }
}

class InternalAuthorizedSdcpActivation implements AuthorizedSdcpActivation {
  readonly kind = "authorized-sdcp-activation" as const;

  constructor(state: { readonly localPrinterId: string; readonly endpoint: string }) {
    activationStates.set(this, Object.freeze({ ...state }));
    Object.freeze(this);
  }
}

function stateFor(authorization: SourceAuthorization): InternalAuthorizationState {
  if (!(authorization instanceof InternalSourceAuthorization)) {
    throw new TypeError("Authorization must be created by Goo Buddy");
  }
  const state = authorizationStates.get(authorization);
  if (state === undefined) throw new TypeError("Authorization state is unavailable");
  return state;
}

function makeAuthorization(state: InternalAuthorizationState): SourceAuthorization {
  return new InternalSourceAuthorization(state);
}

function accepted(state: InternalAuthorizationState): SourceAuthorizationTransition {
  return Object.freeze({ authorization: makeAuthorization(state), disposition: "accepted" });
}

function rejected(
  authorization: SourceAuthorization,
  reason: SourceAuthorizationRejectionReason
): SourceAuthorizationTransition {
  return Object.freeze({
    authorization,
    disposition: "rejected",
    rejection: Object.freeze({ reason })
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function forbiddenFieldReason(record: Record<string, unknown>): SourceAuthorizationRejectionReason | undefined {
  for (const key of Object.keys(record)) {
    const normalized = key.toLowerCase().replace(/[_-]/gu, "");
    if (normalized === "printers") return "multiple_printers_forbidden";
    if (FORBIDDEN_FIELD_NAMES.has(normalized)) return "forbidden_configuration_field";
  }
  return undefined;
}

function unknownKey(record: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  return Object.keys(record).some((key) => !allowed.has(key));
}

function parseTimestamp(value: unknown): ParsedTimestamp | undefined {
  const match = typeof value === "string" ? TIMESTAMP_PATTERN.exec(value) : null;
  if (match === null) return undefined;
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

function validLocalPrinterId(value: unknown): value is string {
  return typeof value === "string" && LOCAL_PRINTER_ID_PATTERN.test(value);
}

function validDisplayLabel(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 80 &&
    value === value.trim() &&
    value === value.normalize("NFC") &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  );
}

function parseCanonicalIpv4(value: unknown):
  | { readonly accepted: true; readonly octets: readonly [number, number, number, number] }
  | { readonly accepted: false; readonly reason: SourceAuthorizationRejectionReason } {
  if (typeof value === "string" && /^(?:::ffff:|0:0:0:0:0:ffff:)/iu.test(value)) {
    return { accepted: false, reason: "ipv4_mapped_address_forbidden" };
  }
  if (typeof value !== "string") {
    return { accepted: false, reason: "malformed_ipv4_address" };
  }
  const match = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/u.exec(value);
  if (match === null) return { accepted: false, reason: "malformed_ipv4_address" };
  const octets = match.slice(1).map(Number);
  if (octets.some((octet) => octet > 255)) {
    return { accepted: false, reason: "malformed_ipv4_address" };
  }
  return {
    accepted: true,
    octets: [octets[0] as number, octets[1] as number, octets[2] as number, octets[3] as number]
  };
}

function validatePrivateAddress(value: unknown): SourceAuthorizationRejectionReason | undefined {
  const parsed = parseCanonicalIpv4(value);
  if (!parsed.accepted) return parsed.reason;
  const [first, second, third, fourth] = parsed.octets;

  if (first === 0) {
    return second === 0 && third === 0 && fourth === 0
      ? "unspecified_address_forbidden"
      : "reserved_address_forbidden";
  }
  if (first === 127) return "loopback_address_forbidden";
  if (first === 169 && second === 254) return "link_local_address_forbidden";
  if (first >= 224 && first <= 239) return "multicast_address_forbidden";
  if (first === 255 && second === 255 && third === 255 && fourth === 255) {
    return "broadcast_address_forbidden";
  }
  if (
    (first === 192 && second === 0 && third === 2) ||
    (first === 198 && second === 51 && third === 100) ||
    (first === 203 && second === 0 && third === 113)
  ) {
    return "documentation_address_forbidden";
  }
  if (
    first >= 240 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 192 && second === 0 && third === 0) ||
    (first === 192 && second === 88 && third === 99) ||
    (first === 198 && (second === 18 || second === 19))
  ) {
    return "reserved_address_forbidden";
  }

  const privateAddress =
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
  if (!privateAddress) return "public_address_forbidden";
  if (fourth === 0 || fourth === 255) return "broadcast_address_forbidden";
  return undefined;
}

function freezeConfiguration(configuration: SdcpSourceConfigurationV1): SdcpSourceConfigurationV1 {
  return Object.freeze({
    ...configuration,
    endpoint: Object.freeze({ ...configuration.endpoint })
  });
}

function validateConfiguration(input: unknown): ValidationResult {
  if (!isRecord(input)) return { accepted: false, reason: "configuration_not_an_object" };
  const forbidden = forbiddenFieldReason(input);
  if (forbidden !== undefined) return { accepted: false, reason: forbidden };
  if (unknownKey(input, CONFIGURATION_KEYS)) {
    return { accepted: false, reason: "unknown_configuration_field" };
  }
  if (input.schemaVersion !== CONFIGURATION_SCHEMA_VERSION) {
    return { accepted: false, reason: "invalid_schema_version" };
  }
  if (!Number.isSafeInteger(input.revision) || (input.revision as number) < 1) {
    return { accepted: false, reason: "invalid_revision" };
  }
  if (!validLocalPrinterId(input.localPrinterId)) {
    return { accepted: false, reason: "invalid_local_printer_id" };
  }
  if (!validDisplayLabel(input.displayLabel)) {
    return { accepted: false, reason: "invalid_display_label" };
  }
  if (input.driverId !== DRIVER_ID) return { accepted: false, reason: "invalid_driver" };
  if (!isRecord(input.endpoint)) return { accepted: false, reason: "endpoint_not_an_object" };
  const forbiddenEndpoint = forbiddenFieldReason(input.endpoint);
  if (forbiddenEndpoint !== undefined) return { accepted: false, reason: forbiddenEndpoint };
  if (unknownKey(input.endpoint, ENDPOINT_KEYS)) {
    return { accepted: false, reason: "unknown_endpoint_field" };
  }
  if (input.endpoint.scheme !== ENDPOINT_SCHEME) {
    return { accepted: false, reason: "invalid_scheme" };
  }
  const addressReason = validatePrivateAddress(input.endpoint.ipv4Address);
  if (addressReason !== undefined) return { accepted: false, reason: addressReason };
  if (input.endpoint.port !== ENDPOINT_PORT) return { accepted: false, reason: "invalid_port" };
  if (input.endpoint.path !== ENDPOINT_PATH) return { accepted: false, reason: "invalid_path" };
  if (input.readOnly !== true) return { accepted: false, reason: "read_only_required" };

  return {
    accepted: true,
    configuration: freezeConfiguration({
      schemaVersion: CONFIGURATION_SCHEMA_VERSION,
      revision: input.revision as number,
      localPrinterId: input.localPrinterId,
      displayLabel: input.displayLabel,
      driverId: DRIVER_ID,
      endpoint: {
        scheme: ENDPOINT_SCHEME,
        ipv4Address: input.endpoint.ipv4Address as string,
        port: ENDPOINT_PORT,
        path: ENDPOINT_PATH
      },
      readOnly: true
    })
  };
}

function canonicalEndpoint(configuration: SdcpSourceConfigurationV1): string {
  return `${configuration.endpoint.scheme}://${configuration.endpoint.ipv4Address}:${configuration.endpoint.port}${configuration.endpoint.path}`;
}

function canonicalAuthorizationSerialization(configuration: SdcpSourceConfigurationV1): string {
  return JSON.stringify([
    "goo-buddy.sdcp-source.authorization",
    AUTHORIZATION_DIGEST_VERSION,
    configuration.schemaVersion,
    configuration.revision,
    configuration.localPrinterId,
    configuration.displayLabel,
    configuration.driverId,
    canonicalEndpoint(configuration),
    configuration.readOnly
  ]);
}

function authorizationDigest(configuration: SdcpSourceConfigurationV1): string {
  const digest = createHash("sha256")
    .update(canonicalAuthorizationSerialization(configuration), "utf8")
    .digest("hex");
  return `sha256:${digest}`;
}

function approvalStatus(phase: SourceAuthorizationPhase): SourceApprovalStatus {
  if (phase === "pending_confirmation") return "pending";
  if (phase === "authorized" || phase === "enabled" || phase === "disabled") return "approved";
  if (phase === "revoked") return "revoked";
  if (phase === "invalid") return "invalid";
  if (phase === "quarantined") return "quarantined";
  return "unapproved";
}

function baseState(
  phase: SourceAuthorizationPhase,
  consumedConfirmationIds: ReadonlySet<string> = new Set()
): InternalAuthorizationState {
  return {
    phase,
    configuration: undefined,
    pending: undefined,
    approval: undefined,
    consumedConfirmationIds,
    rejectionReason: undefined,
    quarantineReason: undefined
  };
}

function configurationState(
  phase: SourceAuthorizationPhase,
  configuration: SdcpSourceConfigurationV1,
  prior: InternalAuthorizationState
): InternalAuthorizationState {
  return {
    phase,
    configuration,
    pending: undefined,
    approval: undefined,
    consumedConfirmationIds: prior.consumedConfirmationIds,
    rejectionReason: undefined,
    quarantineReason: undefined
  };
}

function consumedIdsWith(state: InternalAuthorizationState, id?: string): ReadonlySet<string> {
  const next = new Set(state.consumedConfirmationIds);
  if (id !== undefined) next.add(id);
  return next;
}

function invalidConfigurationTransition(
  state: InternalAuthorizationState,
  reason: SourceAuthorizationRejectionReason
): SourceAuthorizationTransition {
  const next: InternalAuthorizationState = {
    phase: "invalid",
    configuration: state.configuration,
    pending: undefined,
    approval: undefined,
    consumedConfirmationIds: consumedIdsWith(state, state.pending?.confirmationId),
    rejectionReason: reason,
    quarantineReason: undefined
  };
  return Object.freeze({
    authorization: makeAuthorization(next),
    disposition: "rejected",
    rejection: Object.freeze({ reason })
  });
}

function validApproval(state: InternalAuthorizationState): boolean {
  return (
    state.configuration !== undefined &&
    state.approval !== undefined &&
    state.approval.configurationRevision === state.configuration.revision &&
    state.approval.authorizationDigest === authorizationDigest(state.configuration)
  );
}

export function createSourceAuthorization(): SourceAuthorization {
  return makeAuthorization(baseState("absent"));
}

export function getSourceAuthorizationView(
  authorization: SourceAuthorization
): SourceAuthorizationView {
  const state = stateFor(authorization);
  const configuration = state.configuration;
  return Object.freeze({
    phase: state.phase,
    configured: configuration !== undefined,
    approvalStatus: approvalStatus(state.phase),
    ...(configuration !== undefined
      ? {
          localPrinterId: configuration.localPrinterId,
          displayLabel: configuration.displayLabel,
          driverId: configuration.driverId,
          configurationRevision: configuration.revision,
          readOnly: true as const
        }
      : {}),
    ...(state.rejectionReason !== undefined ? { rejectionReason: state.rejectionReason } : {}),
    ...(state.quarantineReason !== undefined ? { quarantineReason: state.quarantineReason } : {})
  });
}

export function createSdcpSourceDraft(
  authorization: SourceAuthorization,
  input: unknown
): SourceAuthorizationTransition {
  const state = stateFor(authorization);
  if (state.phase !== "absent") return rejected(authorization, "illegal_transition");
  const validation = validateConfiguration(input);
  if (!validation.accepted) {
    return invalidConfigurationTransition(state, validation.reason);
  }
  return accepted(configurationState("draft", validation.configuration, state));
}

export function editSdcpSourceDraft(
  authorization: SourceAuthorization,
  input: unknown
): SourceAuthorizationTransition {
  const state = stateFor(authorization);
  if (
    !["draft", "pending_confirmation", "authorized", "enabled", "disabled"].includes(state.phase) ||
    state.configuration === undefined
  ) {
    return rejected(authorization, "illegal_transition");
  }
  const validation = validateConfiguration(input);
  if (!validation.accepted) {
    return invalidConfigurationTransition(state, validation.reason);
  }
  if (validation.configuration.revision <= state.configuration.revision) {
    return rejected(authorization, "stale_revision");
  }
  const invalidatedState: InternalAuthorizationState = {
    ...configurationState("draft", validation.configuration, state),
    consumedConfirmationIds: consumedIdsWith(state, state.pending?.confirmationId)
  };
  return accepted(invalidatedState);
}

export function beginSdcpSourceConfirmation(
  authorization: SourceAuthorization,
  request: SourceConfirmationRequest
): SourceAuthorizationTransition {
  const state = stateFor(authorization);
  if (state.phase !== "draft" || state.configuration === undefined) {
    return rejected(authorization, "illegal_transition");
  }
  if (!isRecord(request) || unknownKey(request, CONFIRMATION_REQUEST_KEYS)) {
    return rejected(authorization, "unknown_confirmation_field");
  }
  if (!CONFIRMATION_ID_PATTERN.test(request.confirmationId)) {
    return rejected(authorization, "invalid_confirmation_id");
  }
  if (state.consumedConfirmationIds.has(request.confirmationId)) {
    return rejected(authorization, "confirmation_id_replayed");
  }
  const requestedAt = parseTimestamp(request.requestedAt);
  const expiresAt = parseTimestamp(request.expiresAt);
  if (requestedAt === undefined || expiresAt === undefined) {
    return rejected(authorization, "invalid_confirmation_timestamp");
  }
  const windowMs = expiresAt.milliseconds - requestedAt.milliseconds;
  if (windowMs <= 0 || windowMs > MAX_CONFIRMATION_WINDOW_MS) {
    return rejected(authorization, "invalid_confirmation_window");
  }
  const pending: PendingConfirmation = Object.freeze({
    confirmationId: request.confirmationId,
    requestedAt: requestedAt.iso,
    requestedAtMs: requestedAt.milliseconds,
    expiresAt: expiresAt.iso,
    expiresAtMs: expiresAt.milliseconds,
    authorizationDigest: authorizationDigest(state.configuration)
  });
  return accepted({
    ...state,
    phase: "pending_confirmation",
    pending,
    approval: undefined,
    rejectionReason: undefined,
    quarantineReason: undefined
  });
}

export function getSdcpOwnerConfirmationPreview(
  authorization: SourceAuthorization
): SdcpOwnerConfirmationPreview | undefined {
  const state = stateFor(authorization);
  if (state.phase !== "pending_confirmation" || state.configuration === undefined || state.pending === undefined) {
    return undefined;
  }
  const configuration = state.configuration;
  const addressParts = configuration.endpoint.ipv4Address.split(".");
  const addressHint = `${addressParts[0]}.${addressParts[1]}.*.*`;
  return Object.freeze({
    previewVersion: OWNER_PREVIEW_VERSION,
    localPrinterId: configuration.localPrinterId,
    displayLabel: configuration.displayLabel,
    driverId: configuration.driverId,
    configurationRevision: configuration.revision,
    readOnly: true,
    endpoint: Object.freeze({
      scheme: ENDPOINT_SCHEME,
      addressHint,
      port: ENDPOINT_PORT,
      path: ENDPOINT_PATH
    }),
    confirmationId: state.pending.confirmationId,
    requestedAt: state.pending.requestedAt,
    expiresAt: state.pending.expiresAt,
    authorizationDigest: state.pending.authorizationDigest
  });
}

export function confirmSdcpSource(
  authorization: SourceAuthorization,
  confirmation: SourceConfirmationInput
): SourceAuthorizationTransition {
  const state = stateFor(authorization);
  if (!isRecord(confirmation) || unknownKey(confirmation, CONFIRMATION_INPUT_KEYS)) {
    return rejected(authorization, "unknown_confirmation_field");
  }
  if (state.phase !== "pending_confirmation" || state.configuration === undefined || state.pending === undefined) {
    return rejected(
      authorization,
      state.consumedConfirmationIds.has(confirmation.confirmationId)
        ? "confirmation_id_replayed"
        : "illegal_transition"
    );
  }
  const confirmedAt = parseTimestamp(confirmation.confirmedAt);
  if (confirmedAt === undefined) return rejected(authorization, "invalid_confirmation_timestamp");
  if (confirmation.localPrinterId !== state.configuration.localPrinterId) {
    return rejected(authorization, "cross_printer_confirmation");
  }
  if (confirmation.configurationRevision !== state.configuration.revision) {
    return rejected(authorization, "stale_revision");
  }
  if (confirmation.confirmationId !== state.pending.confirmationId) {
    return rejected(
      authorization,
      state.consumedConfirmationIds.has(confirmation.confirmationId)
        ? "confirmation_id_replayed"
        : "confirmation_id_mismatch"
    );
  }
  if (!DIGEST_PATTERN.test(confirmation.authorizationDigest) || confirmation.authorizationDigest !== state.pending.authorizationDigest) {
    return rejected(authorization, "authorization_digest_mismatch");
  }
  if (confirmedAt.milliseconds < state.pending.requestedAtMs) {
    return rejected(authorization, "confirmation_before_request");
  }
  if (confirmedAt.milliseconds >= state.pending.expiresAtMs) {
    return rejected(authorization, "confirmation_expired");
  }
  const approval: Approval = Object.freeze({
    authorizationDigest: state.pending.authorizationDigest,
    confirmedAt: confirmedAt.iso,
    configurationRevision: state.configuration.revision
  });
  return accepted({
    ...state,
    phase: "authorized",
    pending: undefined,
    approval,
    consumedConfirmationIds: consumedIdsWith(state, state.pending.confirmationId),
    rejectionReason: undefined,
    quarantineReason: undefined
  });
}

export function enableSdcpSource(
  authorization: SourceAuthorization
): SourceAuthorizationTransition {
  const state = stateFor(authorization);
  if (state.phase !== "authorized" && state.phase !== "disabled") {
    return rejected(authorization, "illegal_transition");
  }
  if (!validApproval(state)) {
    return accepted({
      ...state,
      phase: "quarantined",
      pending: undefined,
      approval: undefined,
      rejectionReason: "approval_integrity_failure",
      quarantineReason: "configuration_integrity_failure"
    });
  }
  return accepted({ ...state, phase: "enabled", rejectionReason: undefined });
}

export function disableSdcpSource(
  authorization: SourceAuthorization
): SourceAuthorizationTransition {
  const state = stateFor(authorization);
  if (state.phase !== "enabled") return rejected(authorization, "illegal_transition");
  return accepted({ ...state, phase: "disabled" });
}

export function revokeSdcpSource(
  authorization: SourceAuthorization
): SourceAuthorizationTransition {
  const state = stateFor(authorization);
  if (!["pending_confirmation", "authorized", "enabled", "disabled"].includes(state.phase)) {
    return rejected(authorization, "illegal_transition");
  }
  return accepted({
    ...state,
    phase: "revoked",
    pending: undefined,
    approval: undefined,
    consumedConfirmationIds: consumedIdsWith(state, state.pending?.confirmationId),
    rejectionReason: undefined,
    quarantineReason: undefined
  });
}

export function quarantineSdcpSource(
  authorization: SourceAuthorization,
  reason: SourceQuarantineReason
): SourceAuthorizationTransition {
  const state = stateFor(authorization);
  if (state.phase === "absent" || state.phase === "quarantined") {
    return rejected(authorization, "illegal_transition");
  }
  if (reason !== "configuration_integrity_failure" && reason !== "endpoint_policy_failure") {
    return rejected(authorization, "invalid_quarantine_reason");
  }
  return accepted({
    ...state,
    phase: "quarantined",
    pending: undefined,
    approval: undefined,
    consumedConfirmationIds: consumedIdsWith(state, state.pending?.confirmationId),
    rejectionReason: undefined,
    quarantineReason: reason
  });
}

export function recoverSdcpSourceDraft(
  authorization: SourceAuthorization,
  input: unknown
): SourceAuthorizationTransition {
  const state = stateFor(authorization);
  if (!["invalid", "revoked", "quarantined"].includes(state.phase)) {
    return rejected(authorization, "illegal_transition");
  }
  const validation = validateConfiguration(input);
  if (!validation.accepted) {
    return invalidConfigurationTransition(state, validation.reason);
  }
  if (
    state.configuration !== undefined &&
    validation.configuration.revision <= state.configuration.revision
  ) {
    return rejected(authorization, "stale_revision");
  }
  return accepted(configurationState("draft", validation.configuration, state));
}

export function deleteSdcpSource(
  authorization: SourceAuthorization
): SourceAuthorizationTransition {
  const state = stateFor(authorization);
  if (state.phase === "absent") return rejected(authorization, "illegal_transition");
  return accepted(baseState("absent", consumedIdsWith(state, state.pending?.confirmationId)));
}

export function evaluateSdcpSourceBootEligibility(
  authorization: SourceAuthorization,
  durableEvidence?: DurableSourceAuthorizationEvidenceV1
): SourceBootEligibilityDecision {
  const state = stateFor(authorization);
  if (state.phase !== "enabled") {
    return Object.freeze({
      eligible: false,
      phase: state.phase,
      reason: "lifecycle_not_enabled"
    });
  }
  if (!validApproval(state) || state.configuration === undefined || state.approval === undefined) {
    return Object.freeze({
      eligible: false,
      phase: state.phase,
      reason: "approval_integrity_failure"
    });
  }
  if (durableEvidence === undefined) {
    return Object.freeze({
      eligible: false,
      phase: state.phase,
      reason: "durable_evidence_missing"
    });
  }
  const evidenceMatches =
    isRecord(durableEvidence) &&
    !unknownKey(durableEvidence, DURABLE_EVIDENCE_KEYS) &&
    durableEvidence.evidenceVersion === DURABLE_EVIDENCE_VERSION &&
    durableEvidence.localPrinterId === state.configuration.localPrinterId &&
    durableEvidence.configurationRevision === state.configuration.revision &&
    durableEvidence.authorizationDigest === state.approval.authorizationDigest;
  if (!evidenceMatches) {
    return Object.freeze({
      eligible: false,
      phase: state.phase,
      reason: "durable_evidence_mismatch"
    });
  }
  return Object.freeze({ eligible: true, phase: "enabled" });
}

export function createDurableSourceAuthorizationEvidence(
  authorization: SourceAuthorization
): DurableSourceAuthorizationEvidenceV1 | undefined {
  const state = stateFor(authorization);
  if (
    state.configuration === undefined ||
    state.approval === undefined ||
    !validApproval(state) ||
    !["authorized", "enabled", "disabled"].includes(state.phase)
  ) {
    return undefined;
  }
  return Object.freeze({
    evidenceVersion: DURABLE_EVIDENCE_VERSION,
    localPrinterId: state.configuration.localPrinterId,
    configurationRevision: state.configuration.revision,
    authorizationDigest: state.approval.authorizationDigest
  });
}

export function getSdcpSourceConfigurationForOwner(
  authorization: SourceAuthorization
): SdcpSourceConfigurationV1 | undefined {
  const configuration = stateFor(authorization).configuration;
  return configuration === undefined ? undefined : freezeConfiguration(structuredClone(configuration));
}

export function createAuthorizedSdcpActivation(
  authorization: SourceAuthorization,
  durableEvidence: DurableSourceAuthorizationEvidenceV1 | undefined
): AuthorizedSdcpActivationResult {
  const eligibility = evaluateSdcpSourceBootEligibility(authorization, durableEvidence);
  const state = stateFor(authorization);
  if (!eligibility.eligible || state.configuration === undefined) {
    return Object.freeze({ accepted: false, reason: "source_not_boot_eligible" });
  }
  return Object.freeze({
    accepted: true,
    activation: new InternalAuthorizedSdcpActivation({
      localPrinterId: state.configuration.localPrinterId,
      endpoint: canonicalEndpoint(state.configuration)
    })
  });
}

export function resolveAuthorizedSdcpActivationForTransport(
  activation: AuthorizedSdcpActivation
): { readonly localPrinterId: string; readonly endpoint: string } {
  if (!(activation instanceof InternalAuthorizedSdcpActivation)) {
    throw new TypeError("SDCP activation must be issued by Goo Buddy authorization policy");
  }
  const state = activationStates.get(activation);
  if (state === undefined) throw new TypeError("SDCP activation state is unavailable");
  return Object.freeze({ ...state });
}

export function exportSourceAuthorizationPersistence(
  authorization: SourceAuthorization
): PersistedSourceAuthorizationV1 {
  const state = stateFor(authorization);
  return Object.freeze({
    persistenceVersion: 1,
    phase: state.phase,
    ...(state.configuration !== undefined
      ? { configuration: freezeConfiguration(structuredClone(state.configuration)) }
      : {}),
    ...(state.pending !== undefined
      ? {
          pending: Object.freeze({
            confirmationId: state.pending.confirmationId,
            requestedAt: state.pending.requestedAt,
            expiresAt: state.pending.expiresAt,
            authorizationDigest: state.pending.authorizationDigest
          })
        }
      : {}),
    ...(state.approval !== undefined ? { approval: Object.freeze({ ...state.approval }) } : {}),
    consumedConfirmationIds: Object.freeze([...state.consumedConfirmationIds].sort()),
    ...(state.rejectionReason !== undefined ? { rejectionReason: state.rejectionReason } : {}),
    ...(state.quarantineReason !== undefined ? { quarantineReason: state.quarantineReason } : {})
  });
}

const PERSISTENCE_KEYS = new Set([
  "approval",
  "configuration",
  "consumedConfirmationIds",
  "pending",
  "persistenceVersion",
  "phase",
  "quarantineReason",
  "rejectionReason"
]);
const PENDING_PERSISTENCE_KEYS = new Set([
  "authorizationDigest",
  "confirmationId",
  "expiresAt",
  "requestedAt"
]);
const APPROVAL_PERSISTENCE_KEYS = new Set([
  "authorizationDigest",
  "configurationRevision",
  "confirmedAt"
]);
const AUTHORIZATION_PHASES = new Set<SourceAuthorizationPhase>([
  "absent",
  "draft",
  "pending_confirmation",
  "authorized",
  "enabled",
  "disabled",
  "revoked",
  "invalid",
  "quarantined"
]);

export function restoreSourceAuthorizationPersistence(
  input: unknown
): { readonly accepted: true; readonly authorization: SourceAuthorization } | {
  readonly accepted: false;
  readonly reason: "invalid_persisted_authorization";
} {
  const fail = () => Object.freeze({
    accepted: false as const,
    reason: "invalid_persisted_authorization" as const
  });
  if (!isRecord(input) || unknownKey(input, PERSISTENCE_KEYS) || input.persistenceVersion !== 1) {
    return fail();
  }
  if (typeof input.phase !== "string" || !AUTHORIZATION_PHASES.has(input.phase as SourceAuthorizationPhase)) {
    return fail();
  }
  const phase = input.phase as SourceAuthorizationPhase;
  if (
    (input.rejectionReason !== undefined &&
      (typeof input.rejectionReason !== "string" ||
        !AUTHORIZATION_REJECTION_REASONS.has(input.rejectionReason as SourceAuthorizationRejectionReason))) ||
    (input.quarantineReason !== undefined &&
      input.quarantineReason !== "configuration_integrity_failure" &&
      input.quarantineReason !== "endpoint_policy_failure")
  ) {
    return fail();
  }
  const configurationValidation = input.configuration === undefined
    ? undefined
    : validateConfiguration(input.configuration);
  if (configurationValidation !== undefined && !configurationValidation.accepted) return fail();
  const configuration = configurationValidation?.accepted
    ? configurationValidation.configuration
    : undefined;

  if (!Array.isArray(input.consumedConfirmationIds)) return fail();
  const consumed = new Set<string>();
  for (const identifier of input.consumedConfirmationIds) {
    if (typeof identifier !== "string" || !CONFIRMATION_ID_PATTERN.test(identifier) || consumed.has(identifier)) {
      return fail();
    }
    consumed.add(identifier);
  }

  let pending: PendingConfirmation | undefined;
  if (input.pending !== undefined) {
    if (!isRecord(input.pending) || unknownKey(input.pending, PENDING_PERSISTENCE_KEYS)) return fail();
    const requestedAt = parseTimestamp(input.pending.requestedAt);
    const expiresAt = parseTimestamp(input.pending.expiresAt);
    if (
      requestedAt === undefined ||
      expiresAt === undefined ||
      expiresAt.milliseconds <= requestedAt.milliseconds ||
      expiresAt.milliseconds - requestedAt.milliseconds > MAX_CONFIRMATION_WINDOW_MS ||
      typeof input.pending.confirmationId !== "string" ||
      !CONFIRMATION_ID_PATTERN.test(input.pending.confirmationId) ||
      consumed.has(input.pending.confirmationId) ||
      typeof input.pending.authorizationDigest !== "string" ||
      configuration === undefined ||
      input.pending.authorizationDigest !== authorizationDigest(configuration)
    ) {
      return fail();
    }
    pending = Object.freeze({
      confirmationId: input.pending.confirmationId,
      requestedAt: requestedAt.iso,
      requestedAtMs: requestedAt.milliseconds,
      expiresAt: expiresAt.iso,
      expiresAtMs: expiresAt.milliseconds,
      authorizationDigest: input.pending.authorizationDigest
    });
  }

  let approval: Approval | undefined;
  if (input.approval !== undefined) {
    if (!isRecord(input.approval) || unknownKey(input.approval, APPROVAL_PERSISTENCE_KEYS)) return fail();
    const confirmedAt = parseTimestamp(input.approval.confirmedAt);
    if (
      confirmedAt === undefined ||
      configuration === undefined ||
      input.approval.configurationRevision !== configuration.revision ||
      input.approval.authorizationDigest !== authorizationDigest(configuration)
    ) {
      return fail();
    }
    approval = Object.freeze({
      authorizationDigest: input.approval.authorizationDigest as string,
      confirmedAt: confirmedAt.iso,
      configurationRevision: input.approval.configurationRevision as number
    });
  }

  const phaseShapeValid =
    (phase === "absent" && configuration === undefined && pending === undefined && approval === undefined && input.rejectionReason === undefined && input.quarantineReason === undefined) ||
    (phase === "draft" && configuration !== undefined && pending === undefined && approval === undefined && input.rejectionReason === undefined && input.quarantineReason === undefined) ||
    (phase === "pending_confirmation" && configuration !== undefined && pending !== undefined && approval === undefined && input.rejectionReason === undefined && input.quarantineReason === undefined) ||
    (["authorized", "enabled", "disabled"].includes(phase) && configuration !== undefined && pending === undefined && approval !== undefined && input.rejectionReason === undefined && input.quarantineReason === undefined) ||
    (phase === "revoked" && configuration !== undefined && pending === undefined && approval === undefined && input.rejectionReason === undefined && input.quarantineReason === undefined) ||
    (phase === "invalid" && pending === undefined && approval === undefined && typeof input.rejectionReason === "string") ||
    (phase === "quarantined" && pending === undefined && approval === undefined &&
      (input.quarantineReason === "configuration_integrity_failure" || input.quarantineReason === "endpoint_policy_failure"));
  if (!phaseShapeValid) return fail();

  const state: InternalAuthorizationState = {
    phase,
    configuration,
    pending,
    approval,
    consumedConfirmationIds: consumed,
    rejectionReason: typeof input.rejectionReason === "string"
      ? input.rejectionReason as SourceAuthorizationRejectionReason
      : undefined,
    quarantineReason: input.quarantineReason === "configuration_integrity_failure" ||
        input.quarantineReason === "endpoint_policy_failure"
      ? input.quarantineReason
      : undefined
  };
  if ((phase === "authorized" || phase === "enabled" || phase === "disabled") && !validApproval(state)) {
    return fail();
  }
  return Object.freeze({ accepted: true, authorization: makeAuthorization(state) });
}
