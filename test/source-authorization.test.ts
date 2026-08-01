import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import * as authorizationModule from "../server/source-authorization.js";
import {
  beginSdcpSourceConfirmation,
  confirmSdcpSource,
  createAuthorizedSdcpActivation,
  createDurableSourceAuthorizationEvidence,
  createSdcpSourceDraft,
  createSourceAuthorization,
  deleteSdcpSource,
  disableSdcpSource,
  editSdcpSourceDraft,
  enableSdcpSource,
  evaluateSdcpSourceBootEligibility,
  exportSourceAuthorizationPersistence,
  getSdcpOwnerConfirmationPreview,
  getSourceAuthorizationView,
  quarantineSdcpSource,
  recoverSdcpSourceDraft,
  resolveAuthorizedSdcpActivationForTransport,
  restoreSourceAuthorizationPersistence,
  revokeSdcpSource
} from "../server/source-authorization.js";
import type {
  DurableSourceAuthorizationEvidenceV1,
  SdcpOwnerConfirmationPreview,
  SdcpSourceConfigurationV1,
  SourceAuthorization,
  SourceAuthorizationPhase,
  SourceAuthorizationRejectionReason,
  SourceAuthorizationTransition
} from "../shared/source-authorization.js";

const REQUESTED_AT = "2044-04-05T06:07:08.000Z";
const EXPIRES_AT = "2044-04-05T06:12:08.000Z";
const CONFIRMED_AT = "2044-04-05T06:08:08.000Z";
const CONFIRMATION_ID = "synthetic-confirmation-0001";

function configuration(
  overrides: Partial<Omit<SdcpSourceConfigurationV1, "endpoint">> & {
    endpoint?: Partial<SdcpSourceConfigurationV1["endpoint"]>;
  } = {}
): SdcpSourceConfigurationV1 {
  return {
    schemaVersion: 1,
    revision: 1,
    localPrinterId: "synthetic-stage7-printer",
    displayLabel: "Synthetic Workshop Printer",
    driverId: "elegoo.sdcp-v3",
    endpoint: {
      scheme: "ws",
      ipv4Address: "192.168.40.42",
      port: 3030,
      path: "/websocket",
      ...overrides.endpoint
    },
    readOnly: true,
    ...Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== "endpoint"))
  } as SdcpSourceConfigurationV1;
}

function accept(transition: SourceAuthorizationTransition): SourceAuthorization {
  assert.equal(transition.disposition, "accepted");
  assert.equal(transition.rejection, undefined);
  return transition.authorization;
}

function reject(
  transition: SourceAuthorizationTransition,
  reason: SourceAuthorizationRejectionReason
): SourceAuthorization {
  assert.equal(transition.disposition, "rejected");
  assert.deepEqual(transition.rejection, { reason });
  return transition.authorization;
}

function draft(input: unknown = configuration()): SourceAuthorization {
  return accept(createSdcpSourceDraft(createSourceAuthorization(), input));
}

function pending(
  input: SdcpSourceConfigurationV1 = configuration(),
  confirmationId = CONFIRMATION_ID
): { authorization: SourceAuthorization; preview: SdcpOwnerConfirmationPreview } {
  const authorization = accept(beginSdcpSourceConfirmation(draft(input), {
    confirmationId,
    requestedAt: REQUESTED_AT,
    expiresAt: EXPIRES_AT
  }));
  const preview = getSdcpOwnerConfirmationPreview(authorization);
  assert.ok(preview !== undefined);
  return { authorization, preview };
}

function authorized(input: SdcpSourceConfigurationV1 = configuration()): {
  authorization: SourceAuthorization;
  evidence: DurableSourceAuthorizationEvidenceV1;
  preview: SdcpOwnerConfirmationPreview;
} {
  const pendingState = pending(input);
  const authorization = accept(confirmSdcpSource(pendingState.authorization, {
    localPrinterId: input.localPrinterId,
    configurationRevision: input.revision,
    confirmationId: pendingState.preview.confirmationId,
    authorizationDigest: pendingState.preview.authorizationDigest,
    confirmedAt: CONFIRMED_AT
  }));
  return {
    authorization,
    preview: pendingState.preview,
    evidence: {
      evidenceVersion: 1,
      localPrinterId: input.localPrinterId,
      configurationRevision: input.revision,
      authorizationDigest: pendingState.preview.authorizationDigest
    }
  };
}

function stateAt(phase: SourceAuthorizationPhase): SourceAuthorization {
  if (phase === "absent") return createSourceAuthorization();
  if (phase === "invalid") {
    return createSdcpSourceDraft(createSourceAuthorization(), {
      ...configuration(),
      driverId: "synthetic.invalid-driver"
    }).authorization;
  }
  const draftState = draft();
  if (phase === "draft") return draftState;
  const pendingState = accept(beginSdcpSourceConfirmation(draftState, {
    confirmationId: CONFIRMATION_ID,
    requestedAt: REQUESTED_AT,
    expiresAt: EXPIRES_AT
  }));
  if (phase === "pending_confirmation") return pendingState;
  const preview = getSdcpOwnerConfirmationPreview(pendingState);
  assert.ok(preview !== undefined);
  const authorizedState = accept(confirmSdcpSource(pendingState, {
    localPrinterId: "synthetic-stage7-printer",
    configurationRevision: 1,
    confirmationId: CONFIRMATION_ID,
    authorizationDigest: preview.authorizationDigest,
    confirmedAt: CONFIRMED_AT
  }));
  if (phase === "authorized") return authorizedState;
  const enabledState = accept(enableSdcpSource(authorizedState));
  if (phase === "enabled") return enabledState;
  const disabledState = accept(disableSdcpSource(enabledState));
  if (phase === "disabled") return disabledState;
  if (phase === "revoked") return accept(revokeSdcpSource(enabledState));
  return accept(quarantineSdcpSource(enabledState, "endpoint_policy_failure"));
}

test("models the core legal lifecycle without connecting merely because configuration exists", () => {
  let authorization = createSourceAuthorization();
  assert.deepEqual(getSourceAuthorizationView(authorization), {
    phase: "absent",
    configured: false,
    approvalStatus: "unapproved"
  });

  authorization = accept(createSdcpSourceDraft(authorization, configuration()));
  assert.equal(getSourceAuthorizationView(authorization).phase, "draft");
  assert.equal(evaluateSdcpSourceBootEligibility(authorization).eligible, false);

  authorization = accept(beginSdcpSourceConfirmation(authorization, {
    confirmationId: CONFIRMATION_ID,
    requestedAt: REQUESTED_AT,
    expiresAt: EXPIRES_AT
  }));
  assert.equal(getSourceAuthorizationView(authorization).phase, "pending_confirmation");
  const preview = getSdcpOwnerConfirmationPreview(authorization);
  assert.ok(preview !== undefined);

  authorization = accept(confirmSdcpSource(authorization, {
    localPrinterId: "synthetic-stage7-printer",
    configurationRevision: 1,
    confirmationId: CONFIRMATION_ID,
    authorizationDigest: preview.authorizationDigest,
    confirmedAt: CONFIRMED_AT
  }));
  assert.equal(getSourceAuthorizationView(authorization).phase, "authorized");
  assert.equal(evaluateSdcpSourceBootEligibility(authorization).eligible, false);

  authorization = accept(enableSdcpSource(authorization));
  assert.equal(getSourceAuthorizationView(authorization).phase, "enabled");
  authorization = accept(disableSdcpSource(authorization));
  assert.equal(getSourceAuthorizationView(authorization).phase, "disabled");
  authorization = accept(enableSdcpSource(authorization));
  assert.equal(getSourceAuthorizationView(authorization).phase, "enabled");
  authorization = accept(deleteSdcpSource(authorization));
  assert.equal(getSourceAuthorizationView(authorization).phase, "absent");
});

test("covers every legal edit, revoke, quarantine, recovery, and deletion source phase", () => {
  for (const phase of ["draft", "pending_confirmation", "authorized", "enabled", "disabled"] as const) {
    const edited = accept(editSdcpSourceDraft(stateAt(phase), configuration({ revision: 2 })));
    assert.equal(getSourceAuthorizationView(edited).phase, "draft", `edit from ${phase}`);
    assert.equal(getSourceAuthorizationView(edited).approvalStatus, "unapproved");
  }

  for (const phase of ["pending_confirmation", "authorized", "enabled", "disabled"] as const) {
    const revoked = accept(revokeSdcpSource(stateAt(phase)));
    assert.equal(getSourceAuthorizationView(revoked).phase, "revoked", `revoke from ${phase}`);
  }

  for (const phase of [
    "draft",
    "pending_confirmation",
    "authorized",
    "enabled",
    "disabled",
    "revoked",
    "invalid"
  ] as const) {
    const quarantined = accept(quarantineSdcpSource(stateAt(phase), "configuration_integrity_failure"));
    assert.equal(getSourceAuthorizationView(quarantined).phase, "quarantined", `quarantine from ${phase}`);
  }

  for (const phase of ["invalid", "revoked", "quarantined"] as const) {
    const revision = phase === "invalid" ? 1 : 2;
    const recovered = accept(recoverSdcpSourceDraft(stateAt(phase), configuration({ revision })));
    assert.equal(getSourceAuthorizationView(recovered).phase, "draft", `recover from ${phase}`);
  }

  for (const phase of [
    "draft",
    "pending_confirmation",
    "authorized",
    "enabled",
    "disabled",
    "revoked",
    "invalid",
    "quarantined"
  ] as const) {
    const deleted = accept(deleteSdcpSource(stateAt(phase)));
    assert.equal(getSourceAuthorizationView(deleted).phase, "absent", `delete from ${phase}`);
  }
});

test("rejects illegal lifecycle transitions without changing the authorization", () => {
  const cases: Array<{
    state: SourceAuthorization;
    transition: (state: SourceAuthorization) => SourceAuthorizationTransition;
  }> = [
    { state: stateAt("absent"), transition: enableSdcpSource },
    { state: stateAt("absent"), transition: disableSdcpSource },
    { state: stateAt("absent"), transition: deleteSdcpSource },
    { state: stateAt("draft"), transition: enableSdcpSource },
    { state: stateAt("draft"), transition: revokeSdcpSource },
    { state: stateAt("pending_confirmation"), transition: enableSdcpSource },
    {
      state: stateAt("authorized"),
      transition: (state) => beginSdcpSourceConfirmation(state, {
        confirmationId: "synthetic-confirmation-9999",
        requestedAt: REQUESTED_AT,
        expiresAt: EXPIRES_AT
      })
    },
    { state: stateAt("disabled"), transition: disableSdcpSource },
    { state: stateAt("revoked"), transition: enableSdcpSource },
    { state: stateAt("quarantined"), transition: enableSdcpSource },
    {
      state: stateAt("quarantined"),
      transition: (state) => quarantineSdcpSource(state, "endpoint_policy_failure")
    }
  ];

  for (const entry of cases) {
    const transition = entry.transition(entry.state);
    reject(transition, "illegal_transition");
    assert.equal(transition.authorization, entry.state);
  }
});

test("accepts only canonical private RFC1918 unicast addresses across all boundaries", () => {
  const acceptedAddresses = [
    "10.0.0.1",
    "10.255.255.254",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.0.1",
    "192.168.255.254"
  ];
  for (const ipv4Address of acceptedAddresses) {
    const authorization = createSdcpSourceDraft(
      createSourceAuthorization(),
      configuration({ endpoint: { ipv4Address } })
    );
    assert.equal(authorization.disposition, "accepted", ipv4Address);
    assert.equal(getSourceAuthorizationView(authorization.authorization).phase, "draft");
  }
});

test("rejects malformed, mapped, boundary, non-private, and special IPv4 addresses", () => {
  const rejectedAddresses: Array<[string, SourceAuthorizationRejectionReason]> = [
    ["0.0.0.0", "unspecified_address_forbidden"],
    ["0.1.2.3", "reserved_address_forbidden"],
    ["127.0.0.1", "loopback_address_forbidden"],
    ["169.254.1.1", "link_local_address_forbidden"],
    ["224.0.0.1", "multicast_address_forbidden"],
    ["239.255.255.254", "multicast_address_forbidden"],
    ["255.255.255.255", "broadcast_address_forbidden"],
    ["10.0.0.0", "broadcast_address_forbidden"],
    ["10.0.0.255", "broadcast_address_forbidden"],
    ["172.16.4.0", "broadcast_address_forbidden"],
    ["192.168.4.255", "broadcast_address_forbidden"],
    ["192.0.2.1", "documentation_address_forbidden"],
    ["198.51.100.1", "documentation_address_forbidden"],
    ["203.0.113.1", "documentation_address_forbidden"],
    ["100.64.0.1", "reserved_address_forbidden"],
    ["198.18.0.1", "reserved_address_forbidden"],
    ["240.0.0.1", "reserved_address_forbidden"],
    ["8.8.8.8", "public_address_forbidden"],
    ["172.15.255.254", "public_address_forbidden"],
    ["172.32.0.1", "public_address_forbidden"],
    ["192.167.1.1", "public_address_forbidden"],
    ["192.169.1.1", "public_address_forbidden"],
    ["::ffff:192.168.1.2", "ipv4_mapped_address_forbidden"],
    ["0:0:0:0:0:ffff:192.168.1.2", "ipv4_mapped_address_forbidden"],
    ["localhost", "malformed_ipv4_address"],
    ["192.168.001.2", "malformed_ipv4_address"],
    ["192.168.1", "malformed_ipv4_address"],
    ["192.168.1.256", "malformed_ipv4_address"],
    [" 192.168.1.2", "malformed_ipv4_address"],
    ["2001:db8::1", "malformed_ipv4_address"]
  ];

  for (const [ipv4Address, reason] of rejectedAddresses) {
    const transition = createSdcpSourceDraft(
      createSourceAuthorization(),
      configuration({ endpoint: { ipv4Address } })
    );
    reject(transition, reason);
    const serialized = JSON.stringify(getSourceAuthorizationView(transition.authorization));
    assert.ok(!serialized.includes(ipv4Address));
    assert.equal(getSourceAuthorizationView(transition.authorization).phase, "invalid");
  }
});

test("enforces the fixed schema, driver, structured endpoint, and read-only mode", () => {
  const cases: Array<[unknown, SourceAuthorizationRejectionReason]> = [
    [{ ...configuration(), schemaVersion: 2 }, "invalid_schema_version"],
    [{ ...configuration(), revision: 0 }, "invalid_revision"],
    [{ ...configuration(), driverId: "moonraker" }, "invalid_driver"],
    [{ ...configuration(), endpoint: { ...configuration().endpoint, scheme: "wss" } }, "invalid_scheme"],
    [{ ...configuration(), endpoint: { ...configuration().endpoint, port: 80 } }, "invalid_port"],
    [{ ...configuration(), endpoint: { ...configuration().endpoint, path: "/other" } }, "invalid_path"],
    [{ ...configuration(), readOnly: false }, "read_only_required"],
    [{ ...configuration(), url: "ws://192.168.40.42:3030/websocket" }, "forbidden_configuration_field"],
    [{ ...configuration(), hostname: "printer.local" }, "forbidden_configuration_field"],
    [{ ...configuration(), accessCode: "synthetic-forbidden" }, "forbidden_configuration_field"],
    [{ ...configuration(), MainboardID: "synthetic-forbidden" }, "forbidden_configuration_field"],
    [{ ...configuration(), model: "Synthetic Model" }, "forbidden_configuration_field"],
    [{ ...configuration(), capabilities: ["command"] }, "forbidden_configuration_field"],
    [{ ...configuration(), gcode: "synthetic-forbidden" }, "forbidden_configuration_field"],
    [{ ...configuration(), printers: [configuration(), configuration()] }, "multiple_printers_forbidden"],
    [
      { ...configuration(), endpoint: { ...configuration().endpoint, credentials: "synthetic" } },
      "forbidden_configuration_field"
    ],
    [{ ...configuration(), unexpected: true }, "unknown_configuration_field"],
    [{ ...configuration(), endpoint: { ...configuration().endpoint, unexpected: true } }, "unknown_endpoint_field"]
  ];

  for (const [input, reason] of cases) {
    const transition = createSdcpSourceDraft(createSourceAuthorization(), input);
    reject(transition, reason);
    assert.equal(getSourceAuthorizationView(transition.authorization).phase, "invalid");
  }
});

test("validates stable local IDs and canonical owner labels without model inference", () => {
  for (const localPrinterId of ["", "UPPERCASE", " leading", "trailing ", "two spaces", "a".repeat(65)]) {
    reject(
      createSdcpSourceDraft(createSourceAuthorization(), configuration({ localPrinterId })),
      "invalid_local_printer_id"
    );
  }
  for (const displayLabel of ["", " leading", "trailing ", "line\nbreak", "e\u0301"]) {
    reject(
      createSdcpSourceDraft(createSourceAuthorization(), configuration({ displayLabel })),
      "invalid_display_label"
    );
  }
});

test("uses deterministic canonical SHA-256 authorization digests", () => {
  const first = pending();
  const second = pending(configuration(), "synthetic-confirmation-0002");
  assert.equal(first.preview.authorizationDigest, second.preview.authorizationDigest);
  assert.equal(
    first.preview.authorizationDigest,
    "sha256:3b08bb4d8de38b53add3a882245848bb6b79a582deb22ec5e649fb0d7e74e587"
  );
  assert.match(first.preview.authorizationDigest, /^sha256:[0-9a-f]{64}$/u);

  const variants = [
    configuration({ revision: 2 }),
    configuration({ localPrinterId: "synthetic-stage7-printer-b" }),
    configuration({ displayLabel: "Synthetic Other Label" }),
    configuration({ endpoint: { ipv4Address: "192.168.40.43" } })
  ];
  for (let index = 0; index < variants.length; index += 1) {
    const variant = variants[index] as SdcpSourceConfigurationV1;
    const preview = pending(variant, `synthetic-variant-${String(index).padStart(4, "0")}`).preview;
    assert.notEqual(preview.authorizationDigest, first.preview.authorizationDigest);
  }
});

test("confirms only the exact pending printer, revision, nonce, digest, and validity window", () => {
  const attempts: Array<[
    Partial<Parameters<typeof confirmSdcpSource>[1]>,
    SourceAuthorizationRejectionReason
  ]> = [
    [{ localPrinterId: "synthetic-other-printer" }, "cross_printer_confirmation"],
    [{ configurationRevision: 2 }, "stale_revision"],
    [{ confirmationId: "synthetic-confirmation-9999" }, "confirmation_id_mismatch"],
    [{ authorizationDigest: `sha256:${"0".repeat(64)}` }, "authorization_digest_mismatch"],
    [{ confirmedAt: "2044-04-05T06:07:07.999Z" }, "confirmation_before_request"],
    [{ confirmedAt: EXPIRES_AT }, "confirmation_expired"],
    [{ confirmedAt: "not-a-time" }, "invalid_confirmation_timestamp"],
    [{ command: "synthetic-forbidden" } as never, "unknown_confirmation_field"]
  ];

  for (const [overrides, reason] of attempts) {
    const current = pending();
    const transition = confirmSdcpSource(current.authorization, {
      localPrinterId: "synthetic-stage7-printer",
      configurationRevision: 1,
      confirmationId: CONFIRMATION_ID,
      authorizationDigest: current.preview.authorizationDigest,
      confirmedAt: CONFIRMED_AT,
      ...overrides
    });
    reject(transition, reason);
    assert.equal(transition.authorization, current.authorization);
    assert.equal(getSourceAuthorizationView(transition.authorization).phase, "pending_confirmation");
  }

  const successful = authorized();
  const replay = confirmSdcpSource(successful.authorization, {
    localPrinterId: "synthetic-stage7-printer",
    configurationRevision: 1,
    confirmationId: CONFIRMATION_ID,
    authorizationDigest: successful.preview.authorizationDigest,
    confirmedAt: CONFIRMED_AT
  });
  reject(replay, "confirmation_id_replayed");
});

test("bounds pending confirmations using only caller-supplied timestamps and identifiers", () => {
  const requests: Array<[Partial<Parameters<typeof beginSdcpSourceConfirmation>[1]>, SourceAuthorizationRejectionReason]> = [
    [{ confirmationId: "short" }, "invalid_confirmation_id"],
    [{ requestedAt: "not-a-time" }, "invalid_confirmation_timestamp"],
    [{ expiresAt: REQUESTED_AT }, "invalid_confirmation_window"],
    [{ expiresAt: "2044-04-05T06:17:08.001Z" }, "invalid_confirmation_window"],
    [{ command: "synthetic-forbidden" } as never, "unknown_confirmation_field"]
  ];
  for (const [overrides, reason] of requests) {
    const transition = beginSdcpSourceConfirmation(draft(), {
      confirmationId: CONFIRMATION_ID,
      requestedAt: REQUESTED_AT,
      expiresAt: EXPIRES_AT,
      ...overrides
    });
    reject(transition, reason);
  }
});

test("material edits invalidate pending or approved authorization and stale revisions fail closed", () => {
  const firstPending = pending();
  const changedAddress = accept(editSdcpSourceDraft(
    firstPending.authorization,
    configuration({ revision: 2, endpoint: { ipv4Address: "192.168.40.43" } })
  ));
  assert.equal(getSourceAuthorizationView(changedAddress).phase, "draft");
  reject(confirmSdcpSource(changedAddress, {
    localPrinterId: "synthetic-stage7-printer",
    configurationRevision: 1,
    confirmationId: firstPending.preview.confirmationId,
    authorizationDigest: firstPending.preview.authorizationDigest,
    confirmedAt: CONFIRMED_AT
  }), "confirmation_id_replayed");

  const enabled = accept(enableSdcpSource(authorized().authorization));
  const changedId = accept(editSdcpSourceDraft(
    enabled,
    configuration({ revision: 2, localPrinterId: "synthetic-stage7-printer-b" })
  ));
  const view = getSourceAuthorizationView(changedId);
  assert.equal(view.phase, "draft");
  assert.equal(view.approvalStatus, "unapproved");
  assert.equal(evaluateSdcpSourceBootEligibility(changedId).eligible, false);

  const stale = editSdcpSourceDraft(enabled, configuration({ revision: 1, endpoint: { ipv4Address: "192.168.40.44" } }));
  reject(stale, "stale_revision");
  assert.equal(stale.authorization, enabled);

  const invalidEdit = editSdcpSourceDraft(enabled, {
    ...configuration({ revision: 2 }),
    endpoint: { ...configuration().endpoint, scheme: "wss" }
  });
  reject(invalidEdit, "invalid_scheme");
  assert.equal(getSourceAuthorizationView(invalidEdit.authorization).phase, "invalid");
  assert.equal(getSourceAuthorizationView(invalidEdit.authorization).configurationRevision, 1);
  reject(
    recoverSdcpSourceDraft(invalidEdit.authorization, configuration({ revision: 1 })),
    "stale_revision"
  );
  const recovered = accept(
    recoverSdcpSourceDraft(invalidEdit.authorization, configuration({ revision: 2 }))
  );
  assert.equal(getSourceAuthorizationView(recovered).phase, "draft");
});

test("revocation and quarantine require explicit revised recovery and new confirmation", () => {
  const enabled = accept(enableSdcpSource(authorized().authorization));
  const revoked = accept(revokeSdcpSource(enabled));
  assert.equal(getSourceAuthorizationView(revoked).phase, "revoked");
  reject(enableSdcpSource(revoked), "illegal_transition");
  reject(recoverSdcpSourceDraft(revoked, configuration({ revision: 1 })), "stale_revision");
  const recoveredRevocation = accept(recoverSdcpSourceDraft(revoked, configuration({ revision: 2 })));
  assert.equal(getSourceAuthorizationView(recoveredRevocation).phase, "draft");

  const quarantined = accept(quarantineSdcpSource(enabled, "endpoint_policy_failure"));
  assert.deepEqual(getSourceAuthorizationView(quarantined), {
    phase: "quarantined",
    configured: true,
    approvalStatus: "quarantined",
    localPrinterId: "synthetic-stage7-printer",
    displayLabel: "Synthetic Workshop Printer",
    driverId: "elegoo.sdcp-v3",
    configurationRevision: 1,
    readOnly: true,
    quarantineReason: "endpoint_policy_failure"
  });
  reject(enableSdcpSource(quarantined), "illegal_transition");
  const recoveredQuarantine = accept(recoverSdcpSourceDraft(
    quarantined,
    configuration({ revision: 2, endpoint: { ipv4Address: "10.20.30.40" } })
  ));
  assert.equal(getSourceAuthorizationView(recoveredQuarantine).phase, "draft");
  assert.equal(getSourceAuthorizationView(recoveredQuarantine).approvalStatus, "unapproved");

  reject(
    quarantineSdcpSource(enabled, "synthetic-invalid-reason" as "endpoint_policy_failure"),
    "invalid_quarantine_reason"
  );
});

test("boot eligibility requires enabled lifecycle and exact durable evidence", () => {
  const workflow = authorized();
  const enabled = accept(enableSdcpSource(workflow.authorization));
  assert.deepEqual(evaluateSdcpSourceBootEligibility(enabled), {
    eligible: false,
    phase: "enabled",
    reason: "durable_evidence_missing"
  });
  assert.deepEqual(evaluateSdcpSourceBootEligibility(enabled, workflow.evidence), {
    eligible: true,
    phase: "enabled"
  });

  const mismatches: DurableSourceAuthorizationEvidenceV1[] = [
    { ...workflow.evidence, evidenceVersion: 2 as 1 },
    { ...workflow.evidence, localPrinterId: "synthetic-other-printer" },
    { ...workflow.evidence, configurationRevision: 2 },
    { ...workflow.evidence, authorizationDigest: `sha256:${"f".repeat(64)}` },
    { ...workflow.evidence, endpoint: "synthetic-forbidden" } as DurableSourceAuthorizationEvidenceV1
  ];
  for (const evidence of mismatches) {
    assert.deepEqual(evaluateSdcpSourceBootEligibility(enabled, evidence), {
      eligible: false,
      phase: "enabled",
      reason: "durable_evidence_mismatch"
    });
  }

  for (const phase of [
    "absent",
    "draft",
    "pending_confirmation",
    "authorized",
    "disabled",
    "revoked",
    "invalid",
    "quarantined"
  ] as const) {
    assert.deepEqual(evaluateSdcpSourceBootEligibility(stateAt(phase), workflow.evidence), {
      eligible: false,
      phase,
      reason: "lifecycle_not_enabled"
    });
  }
});

test("returns defensive state, dashboard-safe views, and separately redacted owner previews", () => {
  const mutable = configuration();
  const draftState = draft(mutable);
  (mutable.endpoint as { ipv4Address: string }).ipv4Address = "192.168.40.99";
  (mutable as { displayLabel: string }).displayLabel = "Mutated Outside";

  const pendingState = accept(beginSdcpSourceConfirmation(draftState, {
    confirmationId: CONFIRMATION_ID,
    requestedAt: REQUESTED_AT,
    expiresAt: EXPIRES_AT
  }));
  const preview = getSdcpOwnerConfirmationPreview(pendingState);
  assert.ok(preview !== undefined);
  assert.equal(preview.displayLabel, "Synthetic Workshop Printer");
  assert.equal(preview.endpoint.addressHint, "192.168.*.*");
  assert.doesNotMatch(JSON.stringify(preview), /192\.168\.40\.42/);

  const safeView = getSourceAuthorizationView(pendingState);
  const serializedSafeView = JSON.stringify(safeView);
  assert.doesNotMatch(
    serializedSafeView,
    /192\.168|3030|websocket|sha256|synthetic-confirmation|authorizationDigest/
  );
  assert.deepEqual(Object.keys(pendingState), ["kind"]);
  assert.equal(JSON.stringify(pendingState), '{"kind":"source-authorization"}');
  assert.ok(Object.isFrozen(safeView));
  assert.ok(Object.isFrozen(preview));
  assert.ok(Object.isFrozen(preview.endpoint));
  assert.throws(() => {
    (safeView as { phase: string }).phase = "enabled";
  }, TypeError);
  assert.equal(getSourceAuthorizationView(pendingState).phase, "pending_confirmation");
});

test("round-trips validated persistence and issues an opaque exact-endpoint activation only when eligible", () => {
  const workflow = authorized();
  const enabled = accept(enableSdcpSource(workflow.authorization));
  const evidence = createDurableSourceAuthorizationEvidence(enabled);
  assert.deepEqual(evidence, workflow.evidence);

  const persisted = exportSourceAuthorizationPersistence(enabled);
  const restored = restoreSourceAuthorizationPersistence(structuredClone(persisted));
  assert.equal(restored.accepted, true);
  if (!restored.accepted) return;
  assert.deepEqual(getSourceAuthorizationView(restored.authorization), getSourceAuthorizationView(enabled));
  assert.deepEqual(evaluateSdcpSourceBootEligibility(restored.authorization, evidence), {
    eligible: true,
    phase: "enabled"
  });

  const issued = createAuthorizedSdcpActivation(restored.authorization, evidence);
  assert.equal(issued.accepted, true);
  if (!issued.accepted) return;
  assert.deepEqual(Object.keys(issued.activation), ["kind"]);
  assert.doesNotMatch(JSON.stringify(issued.activation), /192\.168|3030|websocket|sha256/u);
  assert.deepEqual(resolveAuthorizedSdcpActivationForTransport(issued.activation), {
    localPrinterId: "synthetic-stage7-printer",
    endpoint: "ws://192.168.40.42:3030/websocket"
  });

  const tampered = structuredClone(persisted) as unknown as Record<string, unknown>;
  const approval = (tampered.approval ?? {}) as Record<string, unknown>;
  approval.authorizationDigest = `sha256:${"0".repeat(64)}`;
  tampered.approval = approval;
  assert.deepEqual(restoreSourceAuthorizationPersistence(tampered), {
    accepted: false,
    reason: "invalid_persisted_authorization"
  });
  assert.deepEqual(createAuthorizedSdcpActivation(enabled, {
    ...workflow.evidence,
    configurationRevision: 2
  }), { accepted: false, reason: "source_not_boot_eligible" });
});

test("round-trips every lifecycle phase through the versioned persistence boundary", () => {
  for (const phase of [
    "absent",
    "draft",
    "pending_confirmation",
    "authorized",
    "enabled",
    "disabled",
    "revoked",
    "invalid",
    "quarantined"
  ] as const) {
    const original = stateAt(phase);
    const restored = restoreSourceAuthorizationPersistence(
      structuredClone(exportSourceAuthorizationPersistence(original))
    );
    assert.equal(restored.accepted, true, phase);
    if (restored.accepted) {
      assert.deepEqual(getSourceAuthorizationView(restored.authorization), getSourceAuthorizationView(original));
    }
  }
});

test("exports only bounded authorization, persistence, and activation operations", async () => {
  assert.deepEqual(Object.keys(authorizationModule).sort(), [
    "beginSdcpSourceConfirmation",
    "confirmSdcpSource",
    "createAuthorizedSdcpActivation",
    "createDurableSourceAuthorizationEvidence",
    "createSdcpSourceDraft",
    "createSourceAuthorization",
    "deleteSdcpSource",
    "disableSdcpSource",
    "editSdcpSourceDraft",
    "enableSdcpSource",
    "evaluateSdcpSourceBootEligibility",
    "exportSourceAuthorizationPersistence",
    "getSdcpOwnerConfirmationPreview",
    "getSdcpSourceConfigurationForOwner",
    "getSourceAuthorizationView",
    "quarantineSdcpSource",
    "recoverSdcpSourceDraft",
    "resolveAuthorizedSdcpActivationForTransport",
    "restoreSourceAuthorizationPersistence",
    "revokeSdcpSource"
  ]);

  const source = await readFile(resolve("server/source-authorization.ts"), "utf8");
  assert.doesNotMatch(source, /node:(?:fs|http|https|net|dgram)|WebSocket|fetch\s*\(|process\.|setTimeout|setInterval|Date\.now|Math\.random|randomUUID|\.send\s*\(|\.write\s*\(/u);
  assert.doesNotMatch(source, /export\s+(?:async\s+)?function\s+\w*(?:command|request|mutation|connect|discover|save|load|write|send)/iu);

  const productionSource = await readFile(resolve("server/app.ts"), "utf8");
  const transportSource = await readFile(resolve("server/sdcp-websocket-transport.ts"), "utf8");
  assert.doesNotMatch(productionSource, /source-authorization|SdcpSourceAuthorization/u);
  assert.match(productionSource, /runtime\.printerViews/u);
  assert.match(transportSource, /resolveAuthorizedSdcpActivationForTransport/u);
  assert.doesNotMatch(transportSource, /\.send\s*\(|Cmd\s*:/u);
});
