import assert from "node:assert/strict";
import test from "node:test";
import type { Server } from "node:http";
import { createGooBuddyServer } from "../server/app.js";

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
