export const SYNTHETIC_OBSERVED_AT = "2030-01-02T03:04:05.000Z";
export const SYNTHETIC_LOCAL_PRINTER_ID = "synthetic-local-printer-001";

export const syntheticNestedStatusPayload: unknown = {
  Data: {
    Status: {
      CurrentStatus: [1],
      TempOfNozzle: 214.5,
      TempTargetNozzle: 215,
      TempOfHotbed: 59.5,
      TempTargetHotbed: 60,
      TempOfBox: 31.25,
      TempTargetBox: 35,
      CurrenCoord: "12.5, 34.25, 6.75",
      PrintInfo: {
        Status: 1,
        CurrentLayer: 25,
        TotalLayer: 100,
        CurrentTicks: 900,
        TotalTicks: 3600,
        Filename: "synthetic-benchmark.gcode",
        ErrorNumber: 0
      }
    },
    MainboardID: "SYNTHETIC-MAINBOARD-ID-NOT-A-LOCAL-ID"
  }
};

export const syntheticNestedAttributesPayload: unknown = {
  Data: {
    Attributes: {
      Name: "Synthetic Workshop Printer",
      MachineName: "Synthetic Centauri-Compatible",
      FirmwareVersion: "SYNTHETIC-3.0.0",
      MainboardID: "SYNTHETIC-MAINBOARD-ID-NOT-A-LOCAL-ID",
      Capabilities: [
        "TEMPERATURE",
        "JOB_STATUS",
        "VIDEO_STREAM",
        "FILE_TRANSFER",
        "PRINT_CONTROL",
        "MOTION",
        "ENCLOSURE",
        "PRINT_HISTORY",
        "CANVAS",
        "UNRECOGNIZED_SYNTHETIC_FEATURE"
      ]
    }
  }
};

export const syntheticDirectAttributesPayload: unknown = {
  Name: "Synthetic Direct Printer",
  MachineName: "Synthetic Direct Model",
  FirmwareVersion: "SYNTHETIC-DIRECT-1",
  Capabilities: ["MATERIAL_STATION"]
};
