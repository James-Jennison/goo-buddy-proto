const PHASE_LABELS = Object.freeze({
  absent: "Not configured",
  draft: "Draft",
  pending_confirmation: "Awaiting exact confirmation",
  authorized: "Authorized",
  enabled: "Enabled",
  disabled: "Disabled",
  revoked: "Revoked",
  invalid: "Invalid",
  quarantined: "Quarantined"
});

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function element(documentRef, tagName, className, text) {
  const node = documentRef.createElement(tagName);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(documentRef, label, action, tone = "secondary") {
  const node = element(documentRef, "button", `setup-button is-${tone}`, label);
  node.type = "button";
  node.setAttribute("data-setup-action", action);
  return node;
}

function statusItem(documentRef, label, value) {
  const item = element(documentRef, "div", "setup-status-item");
  item.append(
    element(documentRef, "dt", "", label),
    element(documentRef, "dd", "", value)
  );
  return item;
}

function setupPanel(documentRef, title, copy) {
  const panel = element(documentRef, "section", "setup-card");
  panel.append(element(documentRef, "h2", "", title), element(documentRef, "p", "setup-copy", copy));
  return panel;
}

function renderUnavailable(root, kind) {
  const documentRef = root.ownerDocument;
  const panel = setupPanel(
    documentRef,
    kind === "loading" ? "Loading setup" : "Setup unavailable",
    kind === "loading"
      ? "Reading the local configuration state."
      : "The loopback setup API could not be loaded. No source changes were made."
  );
  panel.setAttribute("role", kind === "error" ? "alert" : "status");
  root.append(panel);
}

function endpointText(pending) {
  const endpoint = pending?.exactEndpoint;
  if (!isRecord(endpoint)) return "Unavailable";
  if (
    endpoint.scheme !== "ws" ||
    typeof endpoint.ipv4Address !== "string" ||
    endpoint.port !== 3030 ||
    endpoint.path !== "/websocket"
  ) {
    return "Unavailable";
  }
  return `ws://${endpoint.ipv4Address}:3030/websocket`;
}

function renderSetup(root, setup, reason) {
  const documentRef = root.ownerDocument;
  const authorization = isRecord(setup.authorization) ? setup.authorization : {};
  const phase = typeof authorization.phase === "string" ? authorization.phase : "invalid";

  const status = setupPanel(
    documentRef,
    "Source status",
    "Configuration and live activation are separate. Goo Buddy remains in simulator mode until an enabled authorization is explicitly selected."
  );
  const statusList = element(documentRef, "dl", "setup-status-grid");
  statusList.append(
    statusItem(documentRef, "Mode", setup.sourceMode === "authorized_printer" ? "Authorized printer" : "Simulator"),
    statusItem(documentRef, "Authorization", PHASE_LABELS[phase] ?? "Invalid"),
    statusItem(documentRef, "Storage", typeof setup.storageState === "string" ? setup.storageState.replaceAll("_", " ") : "Unavailable"),
    statusItem(documentRef, "Driver", authorization.driverId === "elegoo.sdcp-v3" ? "Elegoo SDCP v3" : "Not configured")
  );
  status.append(statusList);

  const configure = setupPanel(
    documentRef,
    "Centauri Carbon source",
    "Enter one owner-chosen label and one private RFC1918 IPv4 address. Goo Buddy fixes the read-only endpoint to ws, port 3030, and /websocket."
  );
  const form = element(documentRef, "form", "setup-form");
  form.setAttribute("data-setup-form", "draft");
  const labelField = element(documentRef, "label", "setup-field");
  labelField.append(element(documentRef, "span", "", "Printer label"));
  const labelInput = element(documentRef, "input", "");
  labelInput.name = "displayLabel";
  labelInput.required = true;
  labelInput.maxLength = 80;
  labelInput.autocomplete = "off";
  labelInput.value = typeof authorization.displayLabel === "string" ? authorization.displayLabel : "Centauri Carbon";
  labelField.append(labelInput);
  const addressField = element(documentRef, "label", "setup-field");
  addressField.append(element(documentRef, "span", "", "Private IPv4 address"));
  const addressInput = element(documentRef, "input", "");
  addressInput.name = "ipv4Address";
  addressInput.required = true;
  addressInput.inputMode = "decimal";
  addressInput.autocomplete = "off";
  addressInput.placeholder = "192.168.x.x";
  addressField.append(addressInput);
  const save = element(documentRef, "button", "setup-button is-primary", authorization.configured ? "Save as new revision" : "Save draft");
  save.type = "submit";
  form.append(labelField, addressField, save);
  configure.append(form);

  const actions = setupPanel(
    documentRef,
    "Authorization and mode",
    "Review the exact endpoint before confirmation. Enabling does not connect; selecting Authorized printer is the explicit start action."
  );
  const actionRow = element(documentRef, "div", "setup-actions");
  if (phase === "draft") actionRow.append(button(documentRef, "Review exact endpoint", "preview", "primary"));
  if (phase === "pending_confirmation") {
    actionRow.append(
      button(documentRef, "Confirm exact endpoint", "confirm", "primary"),
      button(documentRef, "Revoke pending setup", "revoke", "danger")
    );
  }
  if (phase === "authorized" || phase === "disabled") {
    actionRow.append(button(documentRef, "Enable read-only source", "enable", "primary"));
  }
  if (phase === "enabled") actionRow.append(button(documentRef, "Disable source", "disable"));
  if (["authorized", "enabled", "disabled"].includes(phase)) {
    actionRow.append(button(documentRef, "Revoke authorization", "revoke", "danger"));
  }
  actionRow.append(button(documentRef, "Use simulator", "mode-simulator"));
  if (phase === "enabled") actionRow.append(button(documentRef, "Start authorized printer", "mode-authorized", "primary"));
  if (setup.storageState === "quarantined") {
    actionRow.append(button(documentRef, "Reset quarantined configuration", "reset", "danger"));
  }
  actions.append(actionRow);

  if (typeof reason === "string" && reason !== "") {
    const alert = setupPanel(
      documentRef,
      "Setup change rejected",
      `Nothing was activated. Review the highlighted lifecycle or address policy: ${reason.replaceAll("_", " ")}.`
    );
    alert.setAttribute("role", "alert");
    root.append(alert);
  }
  root.append(status, configure);
  if (isRecord(setup.pendingConfirmation)) {
    const pending = setup.pendingConfirmation;
    const review = setupPanel(
      documentRef,
      "Confirm this exact read-only endpoint",
      "This confirmation binds the printer ID, label, driver, revision, endpoint, and read-only mode. Changing any material field invalidates it."
    );
    review.setAttribute("data-owner-confirmation", "exact");
    const endpoint = element(documentRef, "code", "exact-endpoint", endpointText(pending));
    const details = element(documentRef, "dl", "setup-status-grid");
    details.append(
      statusItem(documentRef, "Printer", typeof pending.displayLabel === "string" ? pending.displayLabel : "Unavailable"),
      statusItem(documentRef, "Driver", pending.driverId === "elegoo.sdcp-v3" ? "Elegoo SDCP v3" : "Unavailable"),
      statusItem(documentRef, "Mode", pending.readOnly === true ? "Read only" : "Invalid"),
      statusItem(documentRef, "Expires", typeof pending.expiresAt === "string" ? pending.expiresAt : "Unavailable")
    );
    review.append(endpoint, details);
    root.append(review);
  }
  root.append(actions);
}

export function renderSettings(root, presentation) {
  root.replaceChildren();
  root.setAttribute("aria-busy", presentation?.kind === "loading" ? "true" : "false");
  if (presentation?.kind === "loading" || presentation?.kind === "error") {
    renderUnavailable(root, presentation.kind);
    return;
  }
  if (!isRecord(presentation?.setup)) {
    renderUnavailable(root, "error");
    return;
  }
  renderSetup(root, presentation.setup, presentation.reason);
}

export async function loadSetup(fetcher = globalThis.fetch) {
  try {
    const response = await fetcher("/api/v1/setup", { headers: { accept: "application/json" } });
    const body = await response.json();
    if (!response.ok || !isRecord(body) || typeof body.csrfToken !== "string" || !isRecord(body.setup)) {
      return { kind: "error" };
    }
    return { kind: "setup", csrfToken: body.csrfToken, setup: body.setup };
  } catch {
    return { kind: "error" };
  }
}

export async function submitSetup(path, body, csrfToken, fetcher = globalThis.fetch) {
  try {
    const response = await fetcher(path, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-goo-buddy-csrf": csrfToken
      },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!isRecord(result) || !isRecord(result.setup)) return { kind: "error" };
    return {
      kind: "setup",
      csrfToken,
      setup: result.setup,
      ...(result.accepted === false && typeof result.reason === "string" ? { reason: result.reason } : {})
    };
  } catch {
    return { kind: "error" };
  }
}
