import type { Capability, PrinterSnapshot } from "./printer.js";

export type DashboardSourcePhase =
  | "disconnected"
  | "waiting"
  | "ready"
  | "stale"
  | "invalid";

export type DashboardConnectionState = "disconnected" | "connected";

export type DashboardFreshnessState =
  | "unavailable"
  | "waiting"
  | "fresh"
  | "stale"
  | "invalid";

export type DashboardErrorCategory =
  | "configuration"
  | "observation"
  | "clock"
  | "identity"
  | "normalization";

export interface DashboardRetainedSnapshot {
  retentionReason: "stale" | "disconnected";
  snapshot: PrinterSnapshot;
}

export interface DashboardSourceView {
  localPrinterId?: string;
  driverId: string;
  phase: DashboardSourcePhase;
  connectionState: DashboardConnectionState;
  freshnessState: DashboardFreshnessState;
  displayName?: string;
  model?: string;
  firmware?: string;
  capabilities: Capability[];
  lastObservationAt?: string;
  summarySource?: "current" | "retained";
  currentSnapshot?: PrinterSnapshot;
  retainedSnapshot?: DashboardRetainedSnapshot;
  errorCategory?: DashboardErrorCategory;
}

export interface DashboardSource {
  readonly kind: "dashboard-source";
}
