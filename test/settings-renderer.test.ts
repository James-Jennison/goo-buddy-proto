import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

class FakeElement {
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  readonly ownerDocument: FakeDocument;
  readonly tagName: string;
  className = "";
  #text = "";

  constructor(ownerDocument: FakeDocument, tagName: string) {
    this.ownerDocument = ownerDocument;
    this.tagName = tagName.toUpperCase();
  }

  get textContent(): string {
    return this.#text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    this.#text = String(value);
    this.children.splice(0);
  }

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes: FakeElement[]): void {
    this.#text = "";
    this.children.splice(0, this.children.length, ...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
}

class FakeDocument {
  createElement(tagName: string): FakeElement {
    return new FakeElement(this, tagName);
  }
}

interface SettingsModule {
  renderSettings(root: FakeElement, presentation: unknown): void;
  loadSetup(fetcher: (url: string, options: unknown) => Promise<{
    ok: boolean;
    json(): Promise<unknown>;
  }>): Promise<Record<string, unknown>>;
  submitSetup(
    path: string,
    body: unknown,
    csrfToken: string,
    fetcher: (url: string, options: Record<string, unknown>) => Promise<{
      json(): Promise<unknown>;
    }>
  ): Promise<Record<string, unknown>>;
}

const settings = await import(pathToFileURL(resolve("web/settings.js")).href) as SettingsModule;

function root(): FakeElement {
  return new FakeDocument().createElement("div");
}

function findAll(node: FakeElement, predicate: (candidate: FakeElement) => boolean): FakeElement[] {
  const matches = predicate(node) ? [node] : [];
  for (const child of node.children) matches.push(...findAll(child, predicate));
  return matches;
}

function setup(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    storageState: "loaded",
    sourceMode: "simulator",
    authorization: {
      phase: "draft",
      configured: true,
      approvalStatus: "unapproved",
      localPrinterId: "centauri-carbon-1",
      displayLabel: "Synthetic Carbon",
      driverId: "elegoo.sdcp-v3",
      configurationRevision: 1,
      readOnly: true
    },
    ...overrides
  };
}

test("renders responsive setup status and only lifecycle-appropriate actions", () => {
  const target = root();
  settings.renderSettings(target, { kind: "setup", setup: setup() });
  assert.equal(target.getAttribute("aria-busy"), "false");
  assert.match(target.textContent, /Centauri Carbon source/);
  assert.match(target.textContent, /Review exact endpoint/);
  assert.match(target.textContent, /Use simulator/);
  assert.doesNotMatch(target.textContent, /Start authorized printer/);
  assert.equal(findAll(target, (node) => node.tagName === "FORM").length, 1);
  assert.equal(findAll(target, (node) => node.tagName === "INPUT").length, 2);
});

test("renders exact owner confirmation and hostile strings strictly as text", () => {
  const hostile = '<img src=x onerror="MUST_NOT_RUN"><script>MUST_NOT_RUN</script>';
  const target = root();
  settings.renderSettings(target, {
    kind: "setup",
    setup: setup({
      authorization: {
        ...setup().authorization as Record<string, unknown>,
        phase: "pending_confirmation",
        approvalStatus: "pending",
        displayLabel: hostile
      },
      pendingConfirmation: {
        previewVersion: 1,
        localPrinterId: "centauri-carbon-1",
        displayLabel: hostile,
        driverId: "elegoo.sdcp-v3",
        configurationRevision: 1,
        readOnly: true,
        endpoint: { scheme: "ws", addressHint: "192.168.*.*", port: 3030, path: "/websocket" },
        exactEndpoint: { scheme: "ws", ipv4Address: "192.168.55.42", port: 3030, path: "/websocket" },
        confirmationId: "synthetic-settings-confirmation",
        requestedAt: "2048-01-01T00:00:00.000Z",
        expiresAt: "2048-01-01T00:10:00.000Z",
        authorizationDigest: `sha256:${"0".repeat(64)}`
      }
    })
  });
  assert.match(target.textContent, /ws:\/\/192\.168\.55\.42:3030\/websocket/);
  assert.match(target.textContent, /<img src=x onerror=/);
  assert.equal(findAll(target, (node) => node.tagName === "IMG").length, 0);
  assert.equal(findAll(target, (node) => node.tagName === "SCRIPT").length, 0);
  assert.match(target.textContent, /Confirm exact endpoint/);
});

test("loads and submits only the fixed local setup API contract", async () => {
  const loaded = await settings.loadSetup(async (url, options) => {
    assert.equal(url, "/api/v1/setup");
    assert.deepEqual(options, { headers: { accept: "application/json" } });
    return {
      ok: true,
      async json() { return { csrfToken: "synthetic-token", setup: setup() }; }
    };
  });
  assert.equal(loaded.kind, "setup");

  const submitted = await settings.submitSetup(
    "/api/v1/setup/mode",
    { mode: "simulator" },
    "synthetic-token",
    async (url, options) => {
      assert.equal(url, "/api/v1/setup/mode");
      assert.equal(options.method, "POST");
      assert.equal((options.headers as Record<string, string>)["x-goo-buddy-csrf"], "synthetic-token");
      assert.equal(options.body, '{"mode":"simulator"}');
      return { async json() { return { accepted: true, setup: setup() }; } };
    }
  );
  assert.equal(submitted.kind, "setup");
});
