export type PrinterState =
  | "offline"
  | "idle"
  | "printing"
  | "paused"
  | "calibrating"
  | "error";

export type Capability =
  | "temperature"
  | "job_status"
  | "camera"
  | "file_transfer"
  | "job_control"
  | "motion"
  | "enclosure"
  | "history"
  | "multi_material";

export interface MaterialSlot {
  id: string;
  position: number;
  color?: string;
  material?: string;
  loaded: boolean;
  rfidDetected?: boolean;
}

export interface MultiMaterialSnapshot {
  system: "canvas" | "unknown";
  activeSlotId?: string;
  slots: MaterialSlot[];
}

export interface TemperatureReading {
  currentC: number;
  targetC: number;
}

export interface PrintJobSnapshot {
  filename: string;
  progressPercent: number;
  currentLayer?: number;
  totalLayers?: number;
  elapsedSeconds?: number;
  remainingSeconds?: number;
}

export interface ToolheadPosition {
  x: number;
  y: number;
  z: number;
}

export interface PrinterSnapshot {
  id: string;
  driverId: string;
  displayName: string;
  model: string;
  firmware: string;
  state: PrinterState;
  observedAt: string;
  capabilities: Capability[];
  temperatures: {
    nozzle?: TemperatureReading;
    bed?: TemperatureReading;
    chamber?: TemperatureReading;
  };
  toolheadPosition?: ToolheadPosition;
  job?: PrintJobSnapshot;
  multiMaterial?: MultiMaterialSnapshot;
}

export interface ReadOnlyPrinterDriver {
  readonly id: string;
  snapshot(): Promise<PrinterSnapshot>;
}
