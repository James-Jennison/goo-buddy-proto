import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  unlink
} from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DurableSourceAuthorizationEvidenceV1, SourceAuthorization } from "../shared/source-authorization.js";
import {
  createSourceAuthorization,
  exportSourceAuthorizationPersistence,
  restoreSourceAuthorizationPersistence,
  type PersistedSourceAuthorizationV1
} from "./source-authorization.js";

const ENVELOPE_VERSION = 1;
const PAYLOAD_VERSION = 1;
const CONFIGURATION_FILENAME = "configuration.json";
const MAX_CONFIGURATION_BYTES = 128 * 1024;
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;

export type ProductionSourceMode = "simulator" | "authorized_printer";
export type ConfigurationLoadState = "empty" | "loaded" | "migrated" | "backup_recovered" | "quarantined";

export interface GooBuddyStoredConfiguration {
  readonly sourceMode: ProductionSourceMode;
  readonly authorization: SourceAuthorization;
  readonly durableEvidence?: DurableSourceAuthorizationEvidenceV1;
}

export interface ConfigurationLoadResult {
  readonly state: ConfigurationLoadState;
  readonly configuration: GooBuddyStoredConfiguration;
}

interface PersistedConfigurationPayloadV1 {
  readonly payloadVersion: 1;
  readonly sourceMode: ProductionSourceMode;
  readonly authorization: PersistedSourceAuthorizationV1;
  readonly durableEvidence?: DurableSourceAuthorizationEvidenceV1;
}

interface ConfigurationEnvelopeV1 {
  readonly envelopeVersion: 1;
  readonly payload: PersistedConfigurationPayloadV1;
  readonly integrity: string;
}

const ENVELOPE_KEYS = new Set(["envelopeVersion", "integrity", "payload"]);
const PAYLOAD_KEYS = new Set(["authorization", "durableEvidence", "payloadVersion", "sourceMode"]);
const EVIDENCE_KEYS = new Set([
  "authorizationDigest",
  "configurationRevision",
  "evidenceVersion",
  "localPrinterId"
]);
const LEGACY_KEYS = new Set(["envelopeVersion", "sourceMode"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(record: Record<string, unknown>, keys: ReadonlySet<string>): boolean {
  return Object.keys(record).every((key) => keys.has(key));
}

function integrityFor(payload: PersistedConfigurationPayloadV1): string {
  const canonical = JSON.stringify(["goo-buddy.configuration-envelope", ENVELOPE_VERSION, payload]);
  return `sha256:${createHash("sha256").update(canonical, "utf8").digest("hex")}`;
}

function evidenceFrom(input: unknown): DurableSourceAuthorizationEvidenceV1 | undefined | false {
  if (input === undefined) return undefined;
  if (
    !isRecord(input) ||
    !hasOnlyKeys(input, EVIDENCE_KEYS) ||
    input.evidenceVersion !== 1 ||
    typeof input.localPrinterId !== "string" ||
    !Number.isSafeInteger(input.configurationRevision) ||
    (input.configurationRevision as number) < 1 ||
    typeof input.authorizationDigest !== "string" ||
    !DIGEST_PATTERN.test(input.authorizationDigest)
  ) {
    return false;
  }
  return Object.freeze({
    evidenceVersion: 1,
    localPrinterId: input.localPrinterId,
    configurationRevision: input.configurationRevision as number,
    authorizationDigest: input.authorizationDigest
  });
}

function freezeStored(configuration: GooBuddyStoredConfiguration): GooBuddyStoredConfiguration {
  return Object.freeze({
    sourceMode: configuration.sourceMode,
    authorization: configuration.authorization,
    ...(configuration.durableEvidence !== undefined
      ? { durableEvidence: Object.freeze({ ...configuration.durableEvidence }) }
      : {})
  });
}

function emptyConfiguration(): GooBuddyStoredConfiguration {
  return freezeStored({ sourceMode: "simulator", authorization: createSourceAuthorization() });
}

function payloadFor(configuration: GooBuddyStoredConfiguration): PersistedConfigurationPayloadV1 {
  return Object.freeze({
    payloadVersion: PAYLOAD_VERSION,
    sourceMode: configuration.sourceMode,
    authorization: exportSourceAuthorizationPersistence(configuration.authorization),
    ...(configuration.durableEvidence !== undefined
      ? { durableEvidence: Object.freeze({ ...configuration.durableEvidence }) }
      : {})
  });
}

function serialize(configuration: GooBuddyStoredConfiguration): string {
  const payload = payloadFor(configuration);
  const envelope: ConfigurationEnvelopeV1 = {
    envelopeVersion: ENVELOPE_VERSION,
    payload,
    integrity: integrityFor(payload)
  };
  return `${JSON.stringify(envelope, null, 2)}\n`;
}

function parseEnvelope(text: string): GooBuddyStoredConfiguration | "legacy_empty" | undefined {
  let decoded: unknown;
  try {
    decoded = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(decoded)) return undefined;
  if (decoded.envelopeVersion === 0) {
    return hasOnlyKeys(decoded, LEGACY_KEYS) && decoded.sourceMode === "simulator"
      ? "legacy_empty"
      : undefined;
  }
  if (!hasOnlyKeys(decoded, ENVELOPE_KEYS) || decoded.envelopeVersion !== ENVELOPE_VERSION) {
    return undefined;
  }
  if (!isRecord(decoded.payload) || !hasOnlyKeys(decoded.payload, PAYLOAD_KEYS)) return undefined;
  if (
    decoded.payload.payloadVersion !== PAYLOAD_VERSION ||
    (decoded.payload.sourceMode !== "simulator" && decoded.payload.sourceMode !== "authorized_printer") ||
    typeof decoded.integrity !== "string"
  ) {
    return undefined;
  }
  const persistedPayload = decoded.payload as unknown as PersistedConfigurationPayloadV1;
  if (decoded.integrity !== integrityFor(persistedPayload)) return undefined;
  const restored = restoreSourceAuthorizationPersistence(decoded.payload.authorization);
  if (!restored.accepted) return undefined;
  const evidence = evidenceFrom(decoded.payload.durableEvidence);
  if (evidence === false) return undefined;
  return freezeStored({
    sourceMode: decoded.payload.sourceMode,
    authorization: restored.authorization,
    ...(evidence !== undefined ? { durableEvidence: evidence } : {})
  });
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export class AtomicConfigurationStore {
  readonly dataDirectory: string;
  readonly configurationPath: string;
  readonly backupPath: string;
  #tail: Promise<void> = Promise.resolve();

  constructor(dataDirectory: string) {
    if (typeof dataDirectory !== "string" || dataDirectory.trim() === "") {
      throw new TypeError("A configuration data directory is required");
    }
    this.dataDirectory = resolve(dataDirectory);
    this.configurationPath = join(this.dataDirectory, CONFIGURATION_FILENAME);
    this.backupPath = `${this.configurationPath}.backup`;
  }

  async load(): Promise<ConfigurationLoadResult> {
    return this.#exclusive(async () => {
      await this.#ensureDirectory();
      const primary = await this.#readCandidate(this.configurationPath);
      if (primary !== undefined) {
        if (primary === "legacy_empty") {
          const configuration = emptyConfiguration();
          await this.#writeAtomic(configuration);
          return Object.freeze({ state: "migrated", configuration });
        }
        return Object.freeze({ state: "loaded", configuration: primary });
      }

      const primaryExisted = await pathExists(this.configurationPath);
      if (primaryExisted) await this.#quarantine(this.configurationPath);
      const backup = await this.#readCandidate(this.backupPath);
      if (backup !== undefined && backup !== "legacy_empty") {
        await this.#writeAtomic(backup, false);
        return Object.freeze({ state: "backup_recovered", configuration: backup });
      }
      const backupExisted = await pathExists(this.backupPath);
      if (backupExisted) await this.#quarantine(this.backupPath);
      return Object.freeze({
        state: primaryExisted || backupExisted ? "quarantined" : "empty",
        configuration: emptyConfiguration()
      });
    });
  }

  async save(configuration: GooBuddyStoredConfiguration): Promise<void> {
    await this.#exclusive(async () => {
      await this.#ensureDirectory();
      await this.#writeAtomic(freezeStored(configuration));
    });
  }

  async resetAfterQuarantine(): Promise<GooBuddyStoredConfiguration> {
    return this.#exclusive(async () => {
      await this.#ensureDirectory();
      if (await pathExists(this.configurationPath)) await this.#quarantine(this.configurationPath);
      if (await pathExists(this.backupPath)) await this.#quarantine(this.backupPath);
      const configuration = emptyConfiguration();
      await this.#writeAtomic(configuration, false);
      return configuration;
    });
  }

  async close(): Promise<void> {
    await this.#tail;
  }

  async #exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(operation, operation);
    this.#tail = result.then(() => undefined, () => undefined);
    return result;
  }

  async #ensureDirectory(): Promise<void> {
    await mkdir(this.dataDirectory, { recursive: true, mode: 0o700 });
    const metadata = await lstat(this.dataDirectory);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
      throw new Error("Configuration data directory must be a real directory");
    }
    await chmod(this.dataDirectory, 0o700);
  }

  async #readCandidate(path: string): Promise<GooBuddyStoredConfiguration | "legacy_empty" | undefined> {
    let metadata;
    try {
      metadata = await lstat(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    if (!metadata.isFile() || metadata.isSymbolicLink() || (metadata.mode & 0o777) !== 0o600) {
      return undefined;
    }
    if (metadata.size > MAX_CONFIGURATION_BYTES) return undefined;
    const text = await readFile(path, "utf8");
    if (Buffer.byteLength(text, "utf8") > MAX_CONFIGURATION_BYTES) return undefined;
    return parseEnvelope(text);
  }

  async #writeAtomic(configuration: GooBuddyStoredConfiguration, rotatePrimary = true): Promise<void> {
    const temporaryPath = `${this.configurationPath}.temporary`;
    if (await pathExists(temporaryPath)) await this.#quarantine(temporaryPath);
    const handle = await open(temporaryPath, "wx", 0o600);
    try {
      await handle.writeFile(serialize(configuration), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await chmod(temporaryPath, 0o600);

    try {
      if (rotatePrimary && await pathExists(this.configurationPath)) {
        if (await pathExists(this.backupPath)) await unlink(this.backupPath);
        await rename(this.configurationPath, this.backupPath);
        await this.#syncDirectory();
      }
      await rename(temporaryPath, this.configurationPath);
      await chmod(this.configurationPath, 0o600);
      await this.#syncDirectory();
    } catch (error) {
      if (await pathExists(temporaryPath)) await unlink(temporaryPath);
      throw error;
    }
  }

  async #quarantine(path: string): Promise<void> {
    let suffix = 0;
    let destination = `${path}.corrupt`;
    while (await pathExists(destination)) {
      suffix += 1;
      destination = `${path}.corrupt.${suffix}`;
    }
    await rename(path, destination);
    await this.#syncDirectory();
  }

  async #syncDirectory(): Promise<void> {
    const directory = await open(this.dataDirectory, "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
}
