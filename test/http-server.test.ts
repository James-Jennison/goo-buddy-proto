import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Server } from "node:http";
import { createGooBuddyServer } from "../server/app.js";
import { AtomicConfigurationStore } from "../server/configuration-store.js";
import { GooBuddyRuntime } from "../server/runtime.js";
import type { SdcpWebSocketTransport, SdcpWebSocketTransportView } from "../server/sdcp-websocket-transport.js";

function assertSafeHeaders(response: Response, contentType: string): void {
  assert.equal(response.headers.get("content-type"), contentType);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function listenOnLoopback(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected an ephemeral loopback TCP address");
  }
  return `http://127.0.0.1:${address.port}`;
}

async function withServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = createGooBuddyServer();
  assert.equal(server.listening, false);
  const baseUrl = await listenOnLoopback(server);
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error === undefined ? resolve() : reject(error));
    });
    assert.equal(server.listening, false);
  }
}

test("printer endpoint returns a dashboard-safe ready simulator view", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/printers`);
    assert.equal(response.status, 200);
    assertSafeHeaders(response, "application/json; charset=utf-8");

    const body: unknown = await response.json();
    assert.ok(isRecord(body));
    assert.ok(Array.isArray(body.printers));
    assert.equal(body.printers.length, 1);

    const view: unknown = body.printers[0];
    assert.ok(isRecord(view));
    assert.deepEqual(Object.keys(view).sort(), [
      "capabilities",
      "connectionState",
      "currentSnapshot",
      "displayName",
      "driverId",
      "firmware",
      "freshnessState",
      "lastObservationAt",
      "localPrinterId",
      "model",
      "phase",
      "summarySource"
    ]);
    assert.equal(view.phase, "ready");
    assert.equal(view.connectionState, "connected");
    assert.equal(view.freshnessState, "fresh");
    assert.equal(view.summarySource, "current");
    assert.ok(isRecord(view.currentSnapshot));
    assert.equal(view.currentSnapshot.state, "printing");
    assert.ok(!("retainedSnapshot" in view));

    for (const rawSnapshotField of [
      "id",
      "state",
      "observedAt",
      "temperatures",
      "toolheadPosition",
      "job",
      "multiMaterial"
    ]) {
      assert.ok(!(rawSnapshotField in view));
    }

    const serialized = JSON.stringify(body);
    assert.doesNotMatch(
      serialized,
      /payload|sessionId|activeSessionId|statusObservedAt|attributesObservedAt|MainboardID|address|credential|accessCode|password|token/i
    );
  });
});

test("health and not-found responses remain compatible", async () => {
  await withServer(async (baseUrl) => {
    const health = await fetch(`${baseUrl}/healthz`);
    assert.equal(health.status, 200);
    assertSafeHeaders(health, "application/json; charset=utf-8");
    assert.deepEqual(await health.json(), { status: "ok", mode: "simulator" });

    const missing = await fetch(`${baseUrl}/does-not-exist`);
    assert.equal(missing.status, 404);
    assertSafeHeaders(missing, "application/json; charset=utf-8");
    assert.deepEqual(await missing.json(), { error: "not_found" });
  });
});

test("dashboard shell and local assets preserve accessibility and compatibility headers", async () => {
  await withServer(async (baseUrl) => {
    const page = await fetch(`${baseUrl}/`);
    assert.equal(page.status, 200);
    assertSafeHeaders(page, "text/html; charset=utf-8");
    const html = await page.text();
    assert.match(html, /<aside[^>]+aria-label="Application navigation"/);
    assert.match(html, /<nav[^>]+aria-label="Primary navigation"/);
    assert.match(html, /<main[^>]+id="main-content"/);
    assert.match(html, /aria-current="page"/);
    assert.match(html, /aria-disabled="true"/);
    assert.match(
      html,
      /<span class="nav-item is-disabled" data-destination="console" aria-disabled="true">/
    );
    assert.match(
      html,
      /<span class="nav-item is-disabled" data-destination="machine" aria-disabled="true">/
    );
    assert.match(html, /<span class="nav-label">Console<\/span>[\s\S]*?<span class="nav-future">Planned<\/span>/);
    assert.match(html, /<span class="nav-label">Machine<\/span>[\s\S]*?<span class="nav-future">Planned<\/span>/);
    assert.doesNotMatch(html, /<a[^>]*>[\s\S]*?(?:Console|Machine)[\s\S]*?<\/a>/);
    assert.match(html, /aria-controls="primary-sidebar"/);
    assert.match(html, /href="#main-content"/);
    assert.doesNotMatch(html, /https?:\/\//);

    const assets = [
      ["/app.js", "text/javascript; charset=utf-8"],
      ["/dashboard.js", "text/javascript; charset=utf-8"],
      ["/settings.js", "text/javascript; charset=utf-8"],
      ["/styles.css", "text/css; charset=utf-8"]
    ] as const;
    const bodies = new Map<string, string>();
    for (const [path, contentType] of assets) {
      const response = await fetch(`${baseUrl}${path}`);
      assert.equal(response.status, 200);
      assertSafeHeaders(response, contentType);
      bodies.set(path, await response.text());
    }

    assert.match(bodies.get("/app.js") ?? "", /loadDashboardSource/);
    assert.match(bodies.get("/app.js") ?? "", /renderDashboard/);
    assert.match(bodies.get("/dashboard.js") ?? "", /view\.currentSnapshot/);
    assert.match(bodies.get("/dashboard.js") ?? "", /view\.retainedSnapshot\.snapshot/);
    assert.match(bodies.get("/styles.css") ?? "", /prefers-reduced-motion/);
    assert.match(bodies.get("/styles.css") ?? "", /max-width: 900px/);
    assert.doesNotMatch(
      [...bodies.values()].join("\n"),
      /\.(?:inner|outer)HTML|insertAdjacentHTML|document\.write/
    );
  });
});

test("loopback setup API enforces CSRF/origin policy and drives the exact read-only lifecycle", async () => {
  const directory = await mkdtemp(join(tmpdir(), "goo-buddy-http-test-"));
  let now = Date.parse("2047-03-04T05:06:07.000Z");
  let started = 0;
  let stopped = 0;
  const liveView = {
    localPrinterId: "centauri-carbon-1",
    driverId: "elegoo.sdcp-v3",
    phase: "waiting",
    connectionState: "connected",
    freshnessState: "waiting",
    capabilities: []
  } satisfies import("../shared/dashboard-source.js").DashboardSourceView;
  const runtime = await GooBuddyRuntime.create({
    store: new AtomicConfigurationStore(directory),
    clock: () => now,
    confirmationIdFactory: () => "synthetic-http-confirmation-0001",
    transportFactory: () => ({
      kind: "sdcp-websocket-transport" as const,
      start() { started += 1; },
      async stop() { stopped += 1; },
      view(): SdcpWebSocketTransportView {
        return {
          phase: "waiting",
          connectionState: "connected",
          reconnectAttempt: 0,
          dashboardSourceView: liveView
        };
      }
    } satisfies SdcpWebSocketTransport)
  });
  const server = createGooBuddyServer({ runtime, csrfToken: "synthetic-csrf-token" });
  const baseUrl = await listenOnLoopback(server);
  const protectedPost = async (path: string, body: unknown, overrides: Record<string, string> = {}) => fetch(
    `${baseUrl}${path}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        "sec-fetch-site": "same-origin",
        "x-goo-buddy-csrf": "synthetic-csrf-token",
        ...overrides
      },
      body: JSON.stringify(body)
    }
  );
  try {
    const setupResponse = await fetch(`${baseUrl}/api/v1/setup`);
    assert.equal(setupResponse.status, 200);
    assertSafeHeaders(setupResponse, "application/json; charset=utf-8");
    const initial = await setupResponse.json() as Record<string, unknown>;
    assert.equal(initial.csrfToken, "synthetic-csrf-token");
    assert.doesNotMatch(JSON.stringify(initial), /3030|websocket|sha256|192\.168/u);

    const missingOrigin = await fetch(`${baseUrl}/api/v1/setup/draft`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goo-buddy-csrf": "synthetic-csrf-token"
      },
      body: JSON.stringify({ displayLabel: "Synthetic", ipv4Address: "192.168.90.42" })
    });
    assert.equal(missingOrigin.status, 403);
    assert.deepEqual(await missingOrigin.json(), { error: "request_rejected" });

    const crossOrigin = await protectedPost("/api/v1/setup/draft", {
      displayLabel: "Synthetic",
      ipv4Address: "192.168.90.42"
    }, { origin: "http://malicious.invalid" });
    assert.equal(crossOrigin.status, 403);

    const arbitraryUrl = await protectedPost("/api/v1/setup/draft", {
      displayLabel: "Synthetic",
      ipv4Address: "192.168.90.42",
      url: "ws://192.168.90.42:3030/websocket"
    });
    assert.equal(arbitraryUrl.status, 400);
    assert.deepEqual(await arbitraryUrl.json(), { error: "invalid_request" });

    const draft = await protectedPost("/api/v1/setup/draft", {
      displayLabel: "Synthetic Carbon",
      ipv4Address: "192.168.90.42"
    });
    assert.equal(draft.status, 200);
    assert.equal((await draft.json() as { setup: { authorization: { phase: string } } }).setup.authorization.phase, "draft");

    const preview = await protectedPost("/api/v1/setup/preview", {});
    const previewBody = await preview.json() as {
      setup: { pendingConfirmation: { exactEndpoint: { ipv4Address: string; port: number; path: string } } };
    };
    assert.equal(previewBody.setup.pendingConfirmation.exactEndpoint.ipv4Address, "192.168.90.42");
    assert.equal(previewBody.setup.pendingConfirmation.exactEndpoint.port, 3030);
    assert.equal(previewBody.setup.pendingConfirmation.exactEndpoint.path, "/websocket");

    now += 1_000;
    const confirmed = await protectedPost("/api/v1/setup/confirm", {});
    const confirmedText = await confirmed.text();
    assert.match(confirmedText, /"phase":"authorized"/u);
    assert.doesNotMatch(confirmedText, /192\.168\.90\.42|3030|websocket|sha256/u);
    assert.equal((await protectedPost("/api/v1/setup/enable", {})).status, 200);
    assert.equal(started, 0);

    const live = await protectedPost("/api/v1/setup/mode", { mode: "authorized_printer" });
    assert.equal(live.status, 200);
    assert.equal(started, 1);
    const printers = await fetch(`${baseUrl}/api/v1/printers`);
    const printerText = await printers.text();
    assert.match(printerText, /"driverId":"elegoo\.sdcp-v3"/u);
    assert.match(printerText, /"phase":"waiting"/u);
    assert.doesNotMatch(printerText, /192\.168\.90\.42|3030|websocket|sha256|confirmation/u);
    assert.deepEqual(await (await fetch(`${baseUrl}/healthz`)).json(), {
      status: "ok",
      mode: "authorized_printer"
    });

    assert.equal((await protectedPost("/api/v1/setup/revoke", {})).status, 200);
    assert.equal(stopped, 1);
    assert.equal((await runtime.printerViews())[0]?.driverId, "simulated.centauri-v1");
  } finally {
    await new Promise<void>((resolveClose, reject) => {
      server.close((error) => error === undefined ? resolveClose() : reject(error));
    });
    await runtime.shutdown();
    await rm(directory, { recursive: true, force: true });
  }
});
