import type {
  Capability,
  PrinterSnapshot,
  PrinterState,
  PrintJobSnapshot,
  TemperatureReading,
  ToolheadPosition
} from "../shared/printer.js";

const DRIVER_ID = "elegoo.sdcp-v3";

const CAPABILITY_TOKENS: Readonly<Record<string, Capability>> = {
  TEMPERATURE: "temperature",
  TEMPERATURE_REPORTING: "temperature",
  JOB_STATUS: "job_status",
  PRINT_STATUS: "job_status",
  VIDEO_STREAM: "camera",
  CAMERA: "camera",
  FILE_TRANSFER: "file_transfer",
  PRINT_CONTROL: "job_control",
  MOTION: "motion",
  ENCLOSURE: "enclosure",
  PRINT_HISTORY: "history",
  HISTORY: "history",
  CANVAS: "multi_material",
  MULTI_MATERIAL: "multi_material",
  MATERIAL_STATION: "multi_material"
};

const CAPABILITY_ORDER: readonly Capability[] = [
  "temperature",
  "job_status",
  "camera",
  "file_transfer",
  "job_control",
  "motion",
  "enclosure",
  "history",
  "multi_material"
];

const MULTI_MATERIAL_TOKENS = new Set(["CANVAS", "MULTI_MATERIAL", "MATERIAL_STATION"]);

type JsonRecord = Record<string, unknown>;

export interface SdcpNormalizationInput {
  localPrinterId: string;
  observedAt: string;
  statusPayload: unknown;
  attributesPayload?: unknown;
}

export type SdcpNormalizationErrorCode =
  | "invalid_local_printer_id"
  | "invalid_timestamp"
  | "missing_status"
  | "incomplete_identity";

export class SdcpNormalizationError extends Error {
  readonly code: SdcpNormalizationErrorCode;

  constructor(code: SdcpNormalizationErrorCode, message: string) {
    super(message);
    this.name = "SdcpNormalizationError";
    this.code = code;
  }
}

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function hasOwn(record: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function candidateRecords(payload: unknown, container: "Status" | "Attributes"): JsonRecord[] {
  const root = asRecord(payload);
  if (root === undefined) {
    return [];
  }

  const data = asRecord(root.Data);
  const nestedData = asRecord(data?.Data);
  const candidates = [
    asRecord(root[container]),
    asRecord(data?.[container]),
    asRecord(nestedData?.[container]),
    nestedData,
    data,
    root
  ];

  return candidates.filter((candidate): candidate is JsonRecord => candidate !== undefined);
}

function findStatus(payload: unknown): JsonRecord | undefined {
  return candidateRecords(payload, "Status").find((candidate) => hasOwn(candidate, "CurrentStatus"));
}

function findAttributes(payload: unknown): JsonRecord | undefined {
  return candidateRecords(payload, "Attributes").find(
    (candidate) =>
      hasOwn(candidate, "Name") ||
      hasOwn(candidate, "MachineName") ||
      hasOwn(candidate, "FirmwareVersion") ||
      hasOwn(candidate, "Capabilities")
  );
}

function requiredString(record: JsonRecord, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  const number = finiteNumber(value);
  return number !== undefined && number >= 0 ? number : undefined;
}

function temperature(record: JsonRecord, currentKey: string, targetKey: string): TemperatureReading | undefined {
  const currentC = finiteNumber(record[currentKey]);
  const targetC = finiteNumber(record[targetKey]);
  return currentC !== undefined && targetC !== undefined ? { currentC, targetC } : undefined;
}

function normalizedToken(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }

  return value.trim().toUpperCase().replace(/[\s-]+/g, "_");
}

function advertisedCapabilities(attributes: JsonRecord): {
  capabilities: Capability[];
  tokens: Set<string>;
} {
  const rawCapabilities = attributes.Capabilities;
  const tokens = new Set<string>();

  if (Array.isArray(rawCapabilities)) {
    for (const value of rawCapabilities) {
      const token = normalizedToken(value);
      if (token !== undefined) {
        tokens.add(token);
      }
    }
  }

  const detected = new Set<Capability>();
  for (const token of tokens) {
    const capability = CAPABILITY_TOKENS[token];
    if (capability !== undefined) {
      detected.add(capability);
    }
  }

  return {
    capabilities: CAPABILITY_ORDER.filter((capability) => detected.has(capability)),
    tokens
  };
}

function currentMachineCodes(value: unknown): number[] | undefined {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return undefined;
    }

    const codes = value.map(finiteNumber);
    return codes.every((code): code is number => code !== undefined) ? codes : undefined;
  }

  const code = finiteNumber(value);
  return code === undefined ? undefined : [code];
}

function printerState(status: JsonRecord): PrinterState {
  const printInfo = asRecord(status.PrintInfo);
  const errorNumber = finiteNumber(printInfo?.ErrorNumber);
  if (errorNumber !== undefined && errorNumber !== 0) {
    return "error";
  }

  const machineCodes = currentMachineCodes(status.CurrentStatus);
  if (machineCodes === undefined || machineCodes.length !== 1) {
    return "error";
  }

  switch (machineCodes[0]) {
    case 0:
      return "idle";
    case 1: {
      const printStatus = finiteNumber(printInfo?.Status);
      return printStatus === 5 || printStatus === 6 ? "paused" : "printing";
    }
    case 3:
      return "calibrating";
    default:
      return "error";
  }
}

function coordinate(value: unknown): ToolheadPosition | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const rawParts = value.split(",");
  if (rawParts.length !== 3 || rawParts.some((part) => part.trim().length === 0)) {
    return undefined;
  }

  const parts = rawParts.map((part) => Number(part.trim()));
  if (!parts.every(Number.isFinite)) {
    return undefined;
  }

  const [x, y, z] = parts;
  return x !== undefined && y !== undefined && z !== undefined ? { x, y, z } : undefined;
}

function toolheadPosition(status: JsonRecord): ToolheadPosition | undefined {
  return coordinate(status.CurrenCoord) ?? coordinate(status.CurrentCoord);
}

function progressPercent(printInfo: JsonRecord): number | undefined {
  const currentTicks = nonNegativeNumber(printInfo.CurrentTicks);
  const totalTicks = nonNegativeNumber(printInfo.TotalTicks);
  if (currentTicks !== undefined && totalTicks !== undefined && totalTicks > 0 && currentTicks <= totalTicks) {
    return (currentTicks / totalTicks) * 100;
  }

  const currentLayer = nonNegativeNumber(printInfo.CurrentLayer);
  const totalLayers = nonNegativeNumber(printInfo.TotalLayer);
  if (currentLayer !== undefined && totalLayers !== undefined && totalLayers > 0 && currentLayer <= totalLayers) {
    return (currentLayer / totalLayers) * 100;
  }

  return undefined;
}

function printJob(status: JsonRecord): PrintJobSnapshot | undefined {
  const printInfo = asRecord(status.PrintInfo);
  if (printInfo === undefined) {
    return undefined;
  }

  const filename = requiredString(printInfo, "Filename");
  const progress = progressPercent(printInfo);
  if (filename === undefined || progress === undefined) {
    return undefined;
  }

  const currentLayer = nonNegativeNumber(printInfo.CurrentLayer);
  const totalLayers = nonNegativeNumber(printInfo.TotalLayer);

  return {
    filename,
    progressPercent: progress,
    ...(currentLayer !== undefined ? { currentLayer } : {}),
    ...(totalLayers !== undefined ? { totalLayers } : {})
  };
}

function observationTimestamp(value: string): string {
  const rfc3339 =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
  const match = typeof value === "string" ? rfc3339.exec(value) : null;
  if (match === null) {
    throw new SdcpNormalizationError("invalid_timestamp", "Observation timestamp must be a valid date-time string");
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const daysInMonth = month >= 1 && month <= 12 ? new Date(Date.UTC(year, month, 0)).getUTCDate() : 0;
  const timestamp = Date.parse(value);
  if (
    !Number.isFinite(timestamp) ||
    day < 1 ||
    day > daysInMonth ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    throw new SdcpNormalizationError("invalid_timestamp", "Observation timestamp must be a valid date-time string");
  }

  return new Date(timestamp).toISOString();
}

export function normalizeSdcpSnapshot(input: SdcpNormalizationInput): PrinterSnapshot {
  if (typeof input.localPrinterId !== "string" || input.localPrinterId.trim().length === 0) {
    throw new SdcpNormalizationError("invalid_local_printer_id", "Goo Buddy-local printer ID is required");
  }

  const observedAt = observationTimestamp(input.observedAt);
  const status = findStatus(input.statusPayload);
  if (status === undefined) {
    throw new SdcpNormalizationError("missing_status", "A status record containing CurrentStatus is required");
  }

  const attributes =
    findAttributes(input.attributesPayload) ?? findAttributes(input.statusPayload);
  if (attributes === undefined) {
    throw new SdcpNormalizationError("incomplete_identity", "Printer identity attributes are required");
  }

  const displayName = requiredString(attributes, "Name");
  const model = requiredString(attributes, "MachineName");
  const firmware = requiredString(attributes, "FirmwareVersion");
  if (displayName === undefined || model === undefined || firmware === undefined) {
    throw new SdcpNormalizationError(
      "incomplete_identity",
      "Printer identity requires Name, MachineName, and FirmwareVersion"
    );
  }

  const { capabilities, tokens } = advertisedCapabilities(attributes);
  const nozzle = temperature(status, "TempOfNozzle", "TempTargetNozzle");
  const bed = temperature(status, "TempOfHotbed", "TempTargetHotbed");
  const chamber = temperature(status, "TempOfBox", "TempTargetBox");
  const position = toolheadPosition(status);
  const job = printJob(status);
  const hasMultiMaterial = [...tokens].some((token) => MULTI_MATERIAL_TOKENS.has(token));
  const isCanvas = tokens.has("CANVAS");

  return {
    id: input.localPrinterId,
    driverId: DRIVER_ID,
    displayName,
    model,
    firmware,
    state: printerState(status),
    observedAt,
    capabilities,
    temperatures: {
      ...(nozzle !== undefined ? { nozzle } : {}),
      ...(bed !== undefined ? { bed } : {}),
      ...(chamber !== undefined ? { chamber } : {})
    },
    ...(position !== undefined ? { toolheadPosition: position } : {}),
    ...(job !== undefined ? { job } : {}),
    ...(hasMultiMaterial
      ? { multiMaterial: { system: isCanvas ? "canvas" : "unknown", slots: [] } }
      : {})
  };
}
