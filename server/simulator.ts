import type { PrinterSnapshot, ReadOnlyPrinterDriver } from "../shared/printer.js";

const FIXED_OBSERVATION = "2026-07-31T12:00:00.000Z";

export class SimulatedCentauriDriver implements ReadOnlyPrinterDriver {
  readonly id = "simulated.centauri-v1";

  async snapshot(): Promise<PrinterSnapshot> {
    return {
      id: "sim-cc1-0001",
      driverId: this.id,
      displayName: "Workshop Centauri",
      model: "Centauri Carbon",
      firmware: "SIMULATED-OpenCentauri",
      state: "printing",
      observedAt: FIXED_OBSERVATION,
      capabilities: [
        "temperature",
        "job_status",
        "camera",
        "file_transfer",
        "job_control",
        "enclosure",
        "history",
        "multi_material"
      ],
      temperatures: {
        nozzle: { currentC: 219.8, targetC: 220 },
        bed: { currentC: 60.1, targetC: 60 },
        chamber: { currentC: 34.2, targetC: 0 }
      },
      job: {
        filename: "synthetic-calibration-cube.gcode",
        progressPercent: 42,
        currentLayer: 84,
        totalLayers: 200,
        elapsedSeconds: 1512,
        remainingSeconds: 2088
      },
      multiMaterial: {
        system: "canvas",
        activeSlotId: "canvas-1",
        slots: [
          { id: "canvas-1", position: 1, color: "#121212", material: "PLA", loaded: true, rfidDetected: true },
          { id: "canvas-2", position: 2, color: "#f5f5f5", material: "PLA", loaded: false, rfidDetected: true },
          { id: "canvas-3", position: 3, color: "#d74435", material: "PETG", loaded: false, rfidDetected: false },
          { id: "canvas-4", position: 4, color: "#3569d7", material: "PLA", loaded: false, rfidDetected: false }
        ]
      }
    };
  }
}

