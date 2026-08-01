import { randomBytes } from "node:crypto";
import type { DashboardSourceView } from "../shared/dashboard-source.js";
import type {
  SdcpOwnerConfirmationPreview,
  SourceAuthorization,
  SourceAuthorizationRejectionReason,
  SourceAuthorizationView
} from "../shared/source-authorization.js";
import { createSimulatorDashboardSource, getDashboardSourceView } from "./dashboard-source.js";
import {
  AtomicConfigurationStore,
  type ConfigurationLoadState,
  type GooBuddyStoredConfiguration,
  type ProductionSourceMode
} from "./configuration-store.js";
import {
  createAuthorizedSdcpWebSocketTransport,
  type SdcpWebSocketTransport,
  type SdcpWebSocketTransportPhase
} from "./sdcp-websocket-transport.js";
import {
  beginSdcpSourceConfirmation,
  confirmSdcpSource,
  createAuthorizedSdcpActivation,
  createDurableSourceAuthorizationEvidence,
  createSdcpSourceDraft,
  disableSdcpSource,
  editSdcpSourceDraft,
  enableSdcpSource,
  getSdcpOwnerConfirmationPreview,
  getSdcpSourceConfigurationForOwner,
  getSourceAuthorizationView,
  recoverSdcpSourceDraft,
  revokeSdcpSource,
  type AuthorizedSdcpActivation
} from "./source-authorization.js";

const CONFIRMATION_WINDOW_MS = 10 * 60 * 1_000;
const LOCAL_PRINTER_ID = "centauri-carbon-1";

export interface GooBuddySetupView {
  readonly storageState: ConfigurationLoadState;
  readonly sourceMode: ProductionSourceMode;
  readonly authorization: SourceAuthorizationView;
  readonly liveTransportPhase?: SdcpWebSocketTransportPhase;
  readonly pendingConfirmation?: OwnerExactConfirmationView;
}

export interface OwnerExactConfirmationView extends SdcpOwnerConfirmationPreview {
  readonly exactEndpoint: {
    readonly scheme: "ws";
    readonly ipv4Address: string;
    readonly port: 3030;
    readonly path: "/websocket";
  };
}

type SetupRejectionReason =
  | SourceAuthorizationRejectionReason
  | "storage_quarantined"
  | "source_not_boot_eligible"
  | "transport_activation_failed";

export type SetupActionResult =
  | { readonly accepted: true; readonly setup: GooBuddySetupView }
  | {
      readonly accepted: false;
      readonly reason: SetupRejectionReason;
      readonly setup: GooBuddySetupView;
    };

export interface GooBuddyRuntimeOptions {
  readonly store: AtomicConfigurationStore;
  readonly clock?: () => number;
  readonly confirmationIdFactory?: () => string;
  readonly transportFactory?: (activation: AuthorizedSdcpActivation) => SdcpWebSocketTransport;
}

function defaultConfirmationId(): string {
  return `owner-${randomBytes(24).toString("base64url")}`;
}

function iso(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) throw new TypeError("Runtime clock must return a finite value");
  return new Date(milliseconds).toISOString();
}

function defaultTransportFactory(activation: AuthorizedSdcpActivation): SdcpWebSocketTransport {
  return createAuthorizedSdcpWebSocketTransport({
    activation,
    staleAfterMs: 15_000,
    reconnect: {
      attemptLimit: 10,
      baseDelayMs: 1_000,
      maximumDelayMs: 30_000,
      resetAfterStableMs: 60_000
    }
  });
}

export class GooBuddyRuntime {
  readonly #store: AtomicConfigurationStore;
  readonly #clock: () => number;
  readonly #confirmationIdFactory: () => string;
  readonly #transportFactory: (activation: AuthorizedSdcpActivation) => SdcpWebSocketTransport;
  #stored: GooBuddyStoredConfiguration;
  #storageState: ConfigurationLoadState;
  #transport: SdcpWebSocketTransport | undefined;
  #tail: Promise<void> = Promise.resolve();

  private constructor(options: GooBuddyRuntimeOptions, loaded: {
    state: ConfigurationLoadState;
    configuration: GooBuddyStoredConfiguration;
  }) {
    this.#store = options.store;
    this.#clock = options.clock ?? Date.now;
    this.#confirmationIdFactory = options.confirmationIdFactory ?? defaultConfirmationId;
    this.#transportFactory = options.transportFactory ?? defaultTransportFactory;
    this.#stored = loaded.configuration;
    this.#storageState = loaded.state;
  }

  static async create(options: GooBuddyRuntimeOptions): Promise<GooBuddyRuntime> {
    const loaded = await options.store.load();
    const runtime = new GooBuddyRuntime(options, loaded);
    if (loaded.state === "loaded" && loaded.configuration.sourceMode === "authorized_printer") {
      const started = await runtime.#startAuthorizedTransport();
      if (!started) {
        runtime.#stored = Object.freeze({ ...runtime.#stored, sourceMode: "simulator" });
        await runtime.#store.save(runtime.#stored);
      }
    } else if (loaded.configuration.sourceMode === "authorized_printer") {
      runtime.#stored = Object.freeze({ ...runtime.#stored, sourceMode: "simulator" });
      await runtime.#store.save(runtime.#stored);
    }
    return runtime;
  }

  async printerViews(): Promise<readonly DashboardSourceView[]> {
    if (this.#stored.sourceMode === "authorized_printer" && this.#transport !== undefined) {
      return Object.freeze([this.#transport.view().dashboardSourceView]);
    }
    const simulator = await createSimulatorDashboardSource();
    return Object.freeze([getDashboardSourceView(simulator)]);
  }

  setupView(): GooBuddySetupView {
    const authorization = getSourceAuthorizationView(this.#stored.authorization);
    const preview = getSdcpOwnerConfirmationPreview(this.#stored.authorization);
    const configuration = getSdcpSourceConfigurationForOwner(this.#stored.authorization);
    const pendingConfirmation = preview !== undefined && configuration !== undefined
      ? Object.freeze({
          ...preview,
          exactEndpoint: Object.freeze({ ...configuration.endpoint })
        })
      : undefined;
    return Object.freeze({
      storageState: this.#storageState,
      sourceMode: this.#stored.sourceMode,
      authorization,
      ...(this.#transport !== undefined ? { liveTransportPhase: this.#transport.view().phase } : {}),
      ...(pendingConfirmation !== undefined ? { pendingConfirmation } : {})
    });
  }

  async saveDraft(displayLabel: string, ipv4Address: string): Promise<SetupActionResult> {
    return this.#mutate(async () => {
      if (this.#storageState === "quarantined") return this.#rejected("storage_quarantined");
      const current = getSourceAuthorizationView(this.#stored.authorization);
      const configuration = {
        schemaVersion: 1 as const,
        revision: (current.configurationRevision ?? 0) + 1,
        localPrinterId: LOCAL_PRINTER_ID,
        displayLabel,
        driverId: "elegoo.sdcp-v3" as const,
        endpoint: {
          scheme: "ws" as const,
          ipv4Address,
          port: 3030 as const,
          path: "/websocket" as const
        },
        readOnly: true as const
      };
      await this.#stopTransport();
      const transition = current.phase === "absent"
        ? createSdcpSourceDraft(this.#stored.authorization, configuration)
        : ["invalid", "revoked", "quarantined"].includes(current.phase)
          ? recoverSdcpSourceDraft(this.#stored.authorization, configuration)
          : editSdcpSourceDraft(this.#stored.authorization, configuration);
      if (transition.disposition === "rejected") return this.#rejected(transition.rejection?.reason ?? "illegal_transition");
      this.#stored = Object.freeze({
        sourceMode: "simulator",
        authorization: transition.authorization
      });
      await this.#persist();
      return this.#accepted();
    });
  }

  async beginConfirmation(): Promise<SetupActionResult> {
    return this.#mutate(async () => {
      if (this.#storageState === "quarantined") return this.#rejected("storage_quarantined");
      const requestedAtMs = this.#clock();
      const transition = beginSdcpSourceConfirmation(this.#stored.authorization, {
        confirmationId: this.#confirmationIdFactory(),
        requestedAt: iso(requestedAtMs),
        expiresAt: iso(requestedAtMs + CONFIRMATION_WINDOW_MS)
      });
      if (transition.disposition === "rejected") return this.#rejected(transition.rejection?.reason ?? "illegal_transition");
      this.#stored = Object.freeze({ ...this.#stored, authorization: transition.authorization });
      await this.#persist();
      return this.#accepted();
    });
  }

  async confirmPending(): Promise<SetupActionResult> {
    return this.#mutate(async () => {
      if (this.#storageState === "quarantined") return this.#rejected("storage_quarantined");
      const preview = getSdcpOwnerConfirmationPreview(this.#stored.authorization);
      if (preview === undefined) return this.#rejected("illegal_transition");
      const transition = confirmSdcpSource(this.#stored.authorization, {
        localPrinterId: preview.localPrinterId,
        configurationRevision: preview.configurationRevision,
        confirmationId: preview.confirmationId,
        authorizationDigest: preview.authorizationDigest,
        confirmedAt: iso(this.#clock())
      });
      if (transition.disposition === "rejected") return this.#rejected(transition.rejection?.reason ?? "illegal_transition");
      const durableEvidence = createDurableSourceAuthorizationEvidence(transition.authorization);
      if (durableEvidence === undefined) return this.#rejected("approval_integrity_failure");
      this.#stored = Object.freeze({
        ...this.#stored,
        authorization: transition.authorization,
        durableEvidence
      });
      await this.#persist();
      return this.#accepted();
    });
  }

  async enable(): Promise<SetupActionResult> {
    return this.#simpleTransition(enableSdcpSource);
  }

  async disable(): Promise<SetupActionResult> {
    return this.#mutate(async () => {
      await this.#stopTransport();
      return this.#applyTransition(disableSdcpSource(this.#stored.authorization), true);
    });
  }

  async revoke(): Promise<SetupActionResult> {
    return this.#mutate(async () => {
      await this.#stopTransport();
      return this.#applyTransition(revokeSdcpSource(this.#stored.authorization), true);
    });
  }

  async selectMode(mode: ProductionSourceMode): Promise<SetupActionResult> {
    return this.#mutate(async () => {
      if (mode !== "simulator" && mode !== "authorized_printer") {
        return this.#rejected("illegal_transition");
      }
      if (mode === "simulator") {
        await this.#stopTransport();
        this.#stored = Object.freeze({ ...this.#stored, sourceMode: "simulator" });
        await this.#persist();
        return this.#accepted();
      }
      if (this.#stored.sourceMode === "authorized_printer" && this.#transport !== undefined) {
        return this.#accepted();
      }
      if (this.#storageState === "quarantined") return this.#rejected("storage_quarantined");
      const activation = createAuthorizedSdcpActivation(
        this.#stored.authorization,
        this.#stored.durableEvidence
      );
      if (!activation.accepted) return this.#rejected(activation.reason);
      await this.#stopTransport();
      this.#stored = Object.freeze({ ...this.#stored, sourceMode: "authorized_printer" });
      await this.#persist();
      if (!await this.#activateTransport(activation.activation)) {
        this.#stored = Object.freeze({ ...this.#stored, sourceMode: "simulator" });
        await this.#persist();
        return this.#rejected("transport_activation_failed");
      }
      return this.#accepted();
    });
  }

  async resetAfterQuarantine(): Promise<SetupActionResult> {
    return this.#mutate(async () => {
      if (this.#storageState !== "quarantined") return this.#rejected("illegal_transition");
      await this.#stopTransport();
      this.#stored = await this.#store.resetAfterQuarantine();
      this.#storageState = "empty";
      return this.#accepted();
    });
  }

  async shutdown(): Promise<void> {
    await this.#mutate(async () => {
      await this.#stopTransport();
    });
    await this.#store.close();
  }

  async #simpleTransition(
    operation: (authorization: SourceAuthorization) => ReturnType<typeof enableSdcpSource>
  ): Promise<SetupActionResult> {
    return this.#mutate(async () => this.#applyTransition(operation(this.#stored.authorization), false));
  }

  async #applyTransition(
    transition: ReturnType<typeof enableSdcpSource>,
    forceSimulator: boolean
  ): Promise<SetupActionResult> {
    if (transition.disposition === "rejected") {
      return this.#rejected(transition.rejection?.reason ?? "illegal_transition");
    }
    const durableEvidence = createDurableSourceAuthorizationEvidence(transition.authorization);
    this.#stored = Object.freeze({
      sourceMode: forceSimulator ? "simulator" : this.#stored.sourceMode,
      authorization: transition.authorization,
      ...(durableEvidence !== undefined ? { durableEvidence } : {})
    });
    await this.#persist();
    return this.#accepted();
  }

  async #startAuthorizedTransport(): Promise<boolean> {
    const activation = createAuthorizedSdcpActivation(
      this.#stored.authorization,
      this.#stored.durableEvidence
    );
    if (!activation.accepted) return false;
    return this.#activateTransport(activation.activation);
  }

  async #activateTransport(activation: AuthorizedSdcpActivation): Promise<boolean> {
    let transport: SdcpWebSocketTransport | undefined;
    try {
      transport = this.#transportFactory(activation);
      transport.start();
      this.#transport = transport;
      return true;
    } catch {
      await transport?.stop().catch(() => undefined);
      this.#transport = undefined;
      return false;
    }
  }

  async #stopTransport(): Promise<void> {
    const transport = this.#transport;
    this.#transport = undefined;
    if (transport !== undefined) await transport.stop();
  }

  async #persist(): Promise<void> {
    await this.#store.save(this.#stored);
    this.#storageState = "loaded";
  }

  #accepted(): SetupActionResult {
    return Object.freeze({ accepted: true, setup: this.setupView() });
  }

  #rejected(reason: SetupRejectionReason): SetupActionResult {
    return Object.freeze({ accepted: false, reason, setup: this.setupView() });
  }

  async #mutate<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(operation, operation);
    this.#tail = result.then(() => undefined, () => undefined);
    return result;
  }
}
