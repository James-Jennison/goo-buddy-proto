import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AtomicConfigurationStore } from "../server/configuration-store.js";
import {
  beginSdcpSourceConfirmation,
  confirmSdcpSource,
  createDurableSourceAuthorizationEvidence,
  createSdcpSourceDraft,
  createSourceAuthorization,
  enableSdcpSource,
  getSdcpOwnerConfirmationPreview,
  getSourceAuthorizationView
} from "../server/source-authorization.js";
import type { SourceAuthorization, SourceAuthorizationTransition } from "../shared/source-authorization.js";

function accept(transition: SourceAuthorizationTransition): SourceAuthorization {
  assert.equal(transition.disposition, "accepted");
  return transition.authorization;
}

function enabledAuthorization(): SourceAuthorization {
  let authorization = accept(createSdcpSourceDraft(createSourceAuthorization(), {
    schemaVersion: 1,
    revision: 1,
    localPrinterId: "synthetic-store-printer",
    displayLabel: "Synthetic Store Printer",
    driverId: "elegoo.sdcp-v3",
    endpoint: {
      scheme: "ws",
      ipv4Address: "192.168.77.42",
      port: 3030,
      path: "/websocket"
    },
    readOnly: true
  }));
  authorization = accept(beginSdcpSourceConfirmation(authorization, {
    confirmationId: "synthetic-store-confirmation-0001",
    requestedAt: "2045-01-02T03:04:05.000Z",
    expiresAt: "2045-01-02T03:09:05.000Z"
  }));
  const preview = getSdcpOwnerConfirmationPreview(authorization);
  assert.ok(preview !== undefined);
  authorization = accept(confirmSdcpSource(authorization, {
    localPrinterId: preview.localPrinterId,
    configurationRevision: preview.configurationRevision,
    confirmationId: preview.confirmationId,
    authorizationDigest: preview.authorizationDigest,
    confirmedAt: "2045-01-02T03:05:05.000Z"
  }));
  return accept(enableSdcpSource(authorization));
}

async function withTemporaryStore(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "goo-buddy-store-test-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("atomically persists an enabled authorization with restrictive permissions", async () => {
  await withTemporaryStore(async (directory) => {
    const authorization = enabledAuthorization();
    const evidence = createDurableSourceAuthorizationEvidence(authorization);
    assert.ok(evidence !== undefined);
    const store = new AtomicConfigurationStore(directory);
    await store.save({ sourceMode: "authorized_printer", authorization, durableEvidence: evidence });

    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    assert.equal((await stat(store.configurationPath)).mode & 0o777, 0o600);
    assert.equal((await readdir(directory)).some((name) => name.includes("temporary")), false);

    const loaded = await new AtomicConfigurationStore(directory).load();
    assert.equal(loaded.state, "loaded");
    assert.equal(loaded.configuration.sourceMode, "authorized_printer");
    assert.equal(getSourceAuthorizationView(loaded.configuration.authorization).phase, "enabled");
    assert.deepEqual(loaded.configuration.durableEvidence, evidence);
    const serialized = await readFile(store.configurationPath, "utf8");
    assert.match(serialized, /"envelopeVersion": 1/u);
    assert.match(serialized, /"integrity": "sha256:[0-9a-f]{64}"/u);
  });
});

test("recovers the prior atomic backup and quarantines a corrupt primary", async () => {
  await withTemporaryStore(async (directory) => {
    const store = new AtomicConfigurationStore(directory);
    await store.save({ sourceMode: "simulator", authorization: createSourceAuthorization() });
    const authorization = enabledAuthorization();
    const evidence = createDurableSourceAuthorizationEvidence(authorization);
    assert.ok(evidence !== undefined);
    await store.save({ sourceMode: "authorized_printer", authorization, durableEvidence: evidence });
    await writeFile(store.configurationPath, "{corrupt-primary", { mode: 0o600 });

    const recovered = await new AtomicConfigurationStore(directory).load();
    assert.equal(recovered.state, "backup_recovered");
    assert.equal(recovered.configuration.sourceMode, "simulator");
    assert.equal(getSourceAuthorizationView(recovered.configuration.authorization).phase, "absent");
    assert.ok((await readdir(directory)).some((name) => name === "configuration.json.corrupt"));
    assert.equal((await stat(store.configurationPath)).mode & 0o777, 0o600);
  });
});

test("quarantines corrupt or over-permissive state and fails closed to simulator", async () => {
  await withTemporaryStore(async (directory) => {
    const store = new AtomicConfigurationStore(directory);
    await store.save({ sourceMode: "simulator", authorization: createSourceAuthorization() });
    await chmod(store.configurationPath, 0o644);
    const loaded = await new AtomicConfigurationStore(directory).load();
    assert.equal(loaded.state, "quarantined");
    assert.equal(loaded.configuration.sourceMode, "simulator");
    assert.equal(getSourceAuthorizationView(loaded.configuration.authorization).phase, "absent");
    assert.ok((await readdir(directory)).some((name) => name.endsWith(".corrupt")));
  });
});

test("migrates only the explicit empty simulator v0 boundary and rejects unknown versions", async () => {
  await withTemporaryStore(async (directory) => {
    const store = new AtomicConfigurationStore(directory);
    await writeFile(store.configurationPath, '{"envelopeVersion":0,"sourceMode":"simulator"}\n', {
      mode: 0o600
    });
    const migrated = await store.load();
    assert.equal(migrated.state, "migrated");
    assert.equal(migrated.configuration.sourceMode, "simulator");
    assert.match(await readFile(store.configurationPath, "utf8"), /"envelopeVersion": 1/u);

    await writeFile(store.configurationPath, '{"envelopeVersion":99,"sourceMode":"authorized_printer"}\n', {
      mode: 0o600
    });
    await rm(store.backupPath, { force: true });
    const rejected = await new AtomicConfigurationStore(directory).load();
    assert.equal(rejected.state, "quarantined");
    assert.equal(rejected.configuration.sourceMode, "simulator");
  });
});

test("reset preserves quarantined evidence files while creating a clean empty envelope", async () => {
  await withTemporaryStore(async (directory) => {
    const store = new AtomicConfigurationStore(directory);
    await writeFile(store.configurationPath, "invalid", { mode: 0o600 });
    const quarantined = await store.load();
    assert.equal(quarantined.state, "quarantined");
    const reset = await store.resetAfterQuarantine();
    assert.equal(reset.sourceMode, "simulator");
    assert.equal(getSourceAuthorizationView(reset.authorization).phase, "absent");
    assert.ok((await readdir(directory)).some((name) => name.includes("corrupt")));
    assert.equal((await stat(store.configurationPath)).mode & 0o777, 0o600);
  });
});
