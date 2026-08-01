import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import {
  createAuthorizedSdcpWebSocketTransport,
  createSyntheticLoopbackSdcpWebSocketTransport,
  SdcpWebSocketTransportConfigurationError,
  type SdcpReconnectPolicy,
  type SdcpScheduledTask,
  type SdcpTransportScheduler,
  type SdcpWebSocketTransport,
  type SyntheticLoopbackSdcpWebSocketTransportInput
} from "../server/sdcp-websocket-transport.js";
import {
  beginSdcpSourceConfirmation,
  confirmSdcpSource,
  createAuthorizedSdcpActivation,
  createDurableSourceAuthorizationEvidence,
  createSdcpSourceDraft,
  createSourceAuthorization,
  enableSdcpSource,
  getSdcpOwnerConfirmationPreview
} from "../server/source-authorization.js";
import type { SourceAuthorization, SourceAuthorizationTransition } from "../shared/source-authorization.js";

const BASE_TIME_MS = Date.parse("2042-06-07T08:09:10.000Z");
const LOCAL_PRINTER_ID = "synthetic-stage6-local-printer";
const SYNTHETIC_MAINBOARD_ID = "SYNTHETIC-MAINBOARD-NOT-IDENTITY";
const DEFAULT_RECONNECT: SdcpReconnectPolicy = {
  attemptLimit: 3,
  baseDelayMs: 100,
  maximumDelayMs: 400,
  resetAfterStableMs: 1_000
};

function acceptAuthorization(transition: SourceAuthorizationTransition): SourceAuthorization {
  assert.equal(transition.disposition, "accepted");
  return transition.authorization;
}

function syntheticAuthorizedActivation() {
  let authorization = acceptAuthorization(createSdcpSourceDraft(createSourceAuthorization(), {
    schemaVersion: 1,
    revision: 1,
    localPrinterId: LOCAL_PRINTER_ID,
    displayLabel: "Synthetic Authorized Transport",
    driverId: "elegoo.sdcp-v3",
    endpoint: { scheme: "ws", ipv4Address: "192.168.66.42", port: 3030, path: "/websocket" },
    readOnly: true
  }));
  authorization = acceptAuthorization(beginSdcpSourceConfirmation(authorization, {
    confirmationId: "synthetic-transport-approval-0001",
    requestedAt: "2042-06-07T08:00:00.000Z",
    expiresAt: "2042-06-07T08:05:00.000Z"
  }));
  const preview = getSdcpOwnerConfirmationPreview(authorization);
  assert.ok(preview !== undefined);
  authorization = acceptAuthorization(confirmSdcpSource(authorization, {
    localPrinterId: LOCAL_PRINTER_ID,
    configurationRevision: 1,
    confirmationId: preview.confirmationId,
    authorizationDigest: preview.authorizationDigest,
    confirmedAt: "2042-06-07T08:01:00.000Z"
  }));
  authorization = acceptAuthorization(enableSdcpSource(authorization));
  const evidence = createDurableSourceAuthorizationEvidence(authorization);
  assert.ok(evidence !== undefined);
  const result = createAuthorizedSdcpActivation(authorization, evidence);
  assert.equal(result.accepted, true);
  if (!result.accepted) throw new Error("Synthetic authorization failed");
  return result.activation;
}

interface ScheduledEntry {
  id: number;
  dueAt: number;
  cancelled: boolean;
  task: () => void;
}

class ManualScheduler implements SdcpTransportScheduler {
  nowMs = BASE_TIME_MS;
  #nextId = 1;
  readonly #entries: ScheduledEntry[] = [];

  schedule(delayMs: number, task: () => void): SdcpScheduledTask {
    const entry: ScheduledEntry = {
      id: this.#nextId,
      dueAt: this.nowMs + delayMs,
      cancelled: false,
      task
    };
    this.#nextId += 1;
    this.#entries.push(entry);
    return { cancel: () => { entry.cancelled = true; } };
  }

  pendingDelays(): number[] {
    return this.#entries
      .filter((entry) => !entry.cancelled)
      .map((entry) => entry.dueAt - this.nowMs)
      .sort((left, right) => left - right);
  }

  advanceBy(milliseconds: number): void {
    const target = this.nowMs + milliseconds;
    while (true) {
      const next = this.#entries
        .filter((entry) => !entry.cancelled && entry.dueAt <= target)
        .sort((left, right) => left.dueAt - right.dueAt || left.id - right.id)[0];
      if (next === undefined) break;
      next.cancelled = true;
      this.nowMs = next.dueAt;
      next.task();
    }
    this.nowMs = target;
  }

  runNext(): number {
    const delay = this.pendingDelays()[0];
    if (delay === undefined) throw new Error("No synthetic scheduled task is pending");
    this.advanceBy(delay);
    return delay;
  }

  runAll(): void {
    while (this.pendingDelays().length > 0) this.runNext();
  }
}

interface SyntheticWebSocketFixture {
  endpoint: string;
  server: Server;
  wss: WebSocketServer;
  connections: WebSocket[];
  clientMessages: Buffer[];
  close(): Promise<void>;
}

async function listenLoopback(server: Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a synthetic ephemeral loopback listener");
  }
  return (address as AddressInfo).port;
}

async function syntheticWebSocketFixture(): Promise<SyntheticWebSocketFixture> {
  const server = createServer();
  const wss = new WebSocketServer({ server, path: "/websocket", perMessageDeflate: false });
  const connections: WebSocket[] = [];
  const clientMessages: Buffer[] = [];
  wss.on("connection", (socket) => {
    connections.push(socket);
    socket.on("message", (data) => {
      clientMessages.push(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
    });
  });
  const port = await listenLoopback(server);
  return {
    endpoint: `ws://127.0.0.1:${port}/websocket`,
    server,
    wss,
    connections,
    clientMessages,
    async close() {
      for (const socket of wss.clients) socket.terminate();
      await new Promise<void>((resolve, reject) => {
        wss.close((error) => error === undefined ? resolve() : reject(error));
      });
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error));
      });
      assert.equal(wss.clients.size, 0);
      assert.equal(server.listening, false);
    }
  };
}

interface RejectingFixture {
  endpoint: string;
  server: Server;
  requestCount: number;
  maxParallel: number;
  close(): Promise<void>;
}

async function rejectingUpgradeFixture(redirectLocation?: string): Promise<RejectingFixture> {
  const server = createServer();
  const sockets = new Set<Socket>();
  let requestCount = 0;
  let parallel = 0;
  let maxParallel = 0;
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (_request, socket) => {
    requestCount += 1;
    parallel += 1;
    maxParallel = Math.max(maxParallel, parallel);
    const response = redirectLocation === undefined
      ? "HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n"
      : `HTTP/1.1 302 Found\r\nLocation: ${redirectLocation}\r\nConnection: close\r\n\r\n`;
    socket.end(response, () => {
      parallel -= 1;
    });
  });
  const port = await listenLoopback(server);
  return {
    endpoint: `ws://127.0.0.1:${port}/websocket`,
    server,
    get requestCount() { return requestCount; },
    get maxParallel() { return maxParallel; },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error));
      });
      assert.equal(server.listening, false);
      assert.equal(sockets.size, 0);
    }
  };
}

function transportFor(
  endpoint: string,
  scheduler: ManualScheduler,
  overrides: Partial<SyntheticLoopbackSdcpWebSocketTransportInput> = {}
): SdcpWebSocketTransport {
  let sessionNumber = 0;
  return createSyntheticLoopbackSdcpWebSocketTransport({
    localPrinterId: LOCAL_PRINTER_ID,
    endpoint,
    staleAfterMs: 500,
    reconnect: DEFAULT_RECONNECT,
    limits: {
      maxFrameBytes: 1_024,
      maxDecodedMessageBytes: 512,
      connectionTimeoutMs: 1_000
    },
    scheduler,
    clock: () => scheduler.nowMs,
    sessionIdFactory: () => `synthetic-opaque-session-${++sessionNumber}`,
    jitter: () => 1,
    ...overrides
  });
}

function statusMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    Topic: `sdcp/status/${SYNTHETIC_MAINBOARD_ID}`,
    MainboardID: SYNTHETIC_MAINBOARD_ID,
    Status: {
      CurrentStatus: 1,
      CurrenCoord: "10.5,20.5,30.5",
      TempOfNozzle: 214,
      TempTargetNozzle: 215,
      PrintInfo: {
        Status: 1,
        CurrentTicks: 2,
        TotalTicks: 5,
        Filename: "synthetic-stage6.gcode",
        ErrorNumber: 0
      }
    },
    ...overrides
  };
}

function attributesMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    Topic: `sdcp/attributes/${SYNTHETIC_MAINBOARD_ID}`,
    MainboardID: SYNTHETIC_MAINBOARD_ID,
    Attributes: {
      Name: "Synthetic Stage 6 Printer",
      MachineName: "Synthetic Loopback Model",
      FirmwareVersion: "SYNTHETIC-STAGE6-1",
      Capabilities: ["TEMPERATURE", "JOB_STATUS"]
    },
    ...overrides
  };
}

function sendJson(socket: WebSocket, value: unknown): void {
  socket.send(JSON.stringify(value));
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
}

async function stopAndClose(
  transport: SdcpWebSocketTransport | undefined,
  fixture: SyntheticWebSocketFixture | RejectingFixture
): Promise<void> {
  if (transport !== undefined) await transport.stop();
  await fixture.close();
}

test("construction is passive and rejects every non-canonical endpoint without leaking it", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  let transport: SdcpWebSocketTransport | undefined;
  try {
    transport = transportFor(fixture.endpoint, scheduler);
    assert.equal(fixture.connections.length, 0);
    assert.equal(transport.view().phase, "disconnected");
    assert.deepEqual(Object.keys(transport), ["kind"]);
    assert.deepEqual(
      Object.getOwnPropertyNames(Object.getPrototypeOf(transport)).sort(),
      ["constructor", "start", "stop", "view"]
    );

    const rejected = [
      "wss://127.0.0.1:3030/websocket",
      "ws://user:synthetic-secret@127.0.0.1:3030/websocket",
      "ws://127.0.0.1:3030/websocket#fragment",
      "ws://127.0.0.1:3030/websocket?token=synthetic",
      "ws://localhost:3030/websocket",
      "ws://192.0.2.1:3030/websocket",
      "ws://[::1]:3030/websocket",
      "ws://127.0.0.1/websocket",
      "ws://127.0.0.1:0/websocket",
      "ws://127.0.0.1:3030/ws",
      "not-a-websocket-url"
    ];
    for (const endpoint of rejected) {
      assert.throws(
        () => transportFor(endpoint, new ManualScheduler()),
        (error: unknown) => {
          assert.ok(error instanceof SdcpWebSocketTransportConfigurationError);
          assert.doesNotMatch(String(error), /synthetic-secret|192\.0\.2\.1|token=synthetic/);
          return true;
        }
      );
    }
    assert.equal(fixture.connections.length, 0);
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("authorized transport dials only the capability-bound RFC1918 endpoint through an injected synthetic connector", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  const attemptedEndpoints: string[] = [];
  const transport = createAuthorizedSdcpWebSocketTransport({
    activation: syntheticAuthorizedActivation(),
    staleAfterMs: 500,
    reconnect: DEFAULT_RECONNECT,
    scheduler,
    clock: () => scheduler.nowMs,
    sessionIdFactory: () => "synthetic-authorized-session-0001",
    jitter: () => 1,
    connector: {
      connect(endpoint, options) {
        attemptedEndpoints.push(endpoint);
        return new WebSocket(fixture.endpoint, options);
      }
    }
  });
  try {
    assert.equal(fixture.connections.length, 0);
    transport.start();
    await waitFor(() => fixture.connections.length === 1, "authorized injected connection");
    assert.deepEqual(attemptedEndpoints, ["ws://192.168.66.42:3030/websocket"]);
    const socket = fixture.connections[0] as WebSocket;
    sendJson(socket, statusMessage());
    sendJson(socket, attributesMessage());
    await waitFor(() => transport.view().phase === "ready", "authorized ready view");
    assert.equal(transport.view().dashboardSourceView.driverId, "elegoo.sdcp-v3");
    assert.equal(fixture.clientMessages.length, 0);
    assert.doesNotMatch(JSON.stringify(transport.view()), /192\.168\.66\.42|3030|websocket/u);
  } finally {
    await stopAndClose(transport, fixture);
  }
});

for (const order of ["status-first", "attributes-first"] as const) {
  test(`synthetic loopback ${order} observations project ready without outbound application data`, async () => {
    const fixture = await syntheticWebSocketFixture();
    const scheduler = new ManualScheduler();
    const transport = transportFor(fixture.endpoint, scheduler);
    try {
      transport.start();
      assert.equal(transport.view().phase, "connecting");
      await waitFor(() => fixture.connections.length === 1, "synthetic WebSocket connection");
      await waitFor(() => transport.view().phase === "waiting", "waiting transport view");
      const socket = fixture.connections[0] as WebSocket;
      const messages = order === "status-first"
        ? [statusMessage(), attributesMessage()]
        : [attributesMessage(), statusMessage()];
      sendJson(socket, messages[0]);
      await waitFor(() => transport.view().lastInboundDisposition !== undefined, "first observation");
      assert.equal(transport.view().phase, "waiting");
      assert.equal(transport.view().dashboardSourceView.currentSnapshot, undefined);
      sendJson(socket, messages[1]);
      await waitFor(() => transport.view().phase === "ready", "ready projection");

      const view = transport.view();
      assert.equal(view.connectionState, "connected");
      assert.equal(view.dashboardSourceView.phase, "ready");
      assert.equal(view.dashboardSourceView.currentSnapshot?.id, LOCAL_PRINTER_ID);
      assert.equal(view.dashboardSourceView.currentSnapshot?.displayName, "Synthetic Stage 6 Printer");
      assert.equal(view.dashboardSourceView.currentSnapshot?.job?.progressPercent, 40);
      assert.equal(view.dashboardSourceView.retainedSnapshot, undefined);
      assert.equal(fixture.clientMessages.length, 0);
      assert.doesNotMatch(JSON.stringify(view), /opaque-session|MAINBOARD-NOT-IDENTITY/);
    } finally {
      await stopAndClose(transport, fixture);
      assert.deepEqual(scheduler.pendingDelays(), []);
    }
  });
}

test("caller-driven scheduler surfaces stale data only as retained last-known data", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  const transport = transportFor(fixture.endpoint, scheduler);
  try {
    transport.start();
    await waitFor(() => fixture.connections.length === 1, "stale test connection");
    const socket = fixture.connections[0] as WebSocket;
    sendJson(socket, statusMessage());
    sendJson(socket, attributesMessage());
    await waitFor(() => transport.view().phase === "ready", "ready before stale boundary");

    scheduler.advanceBy(499);
    assert.equal(transport.view().phase, "ready");
    scheduler.advanceBy(1);
    const stale = transport.view();
    assert.equal(stale.phase, "stale");
    assert.equal(stale.dashboardSourceView.currentSnapshot, undefined);
    assert.equal(stale.dashboardSourceView.retainedSnapshot?.retentionReason, "stale");
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("rejects malformed, oversized, and binary input while categorizing unknown and forbidden topics", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  const transport = transportFor(fixture.endpoint, scheduler);
  try {
    transport.start();
    await waitFor(() => fixture.connections.length === 1, "input boundary connection");
    const socket = fixture.connections[0] as WebSocket;

    socket.send("{not-json");
    await waitFor(
      () => transport.view().lastInboundDisposition === "rejected_malformed_json",
      "malformed JSON rejection"
    );
    assert.equal(transport.view().phase, "invalid");

    sendJson(socket, { Topic: `sdcp/unknown/${SYNTHETIC_MAINBOARD_ID}`, Raw: "MUST_NOT_ESCAPE" });
    await waitFor(
      () => transport.view().lastInboundDisposition === "ignored_unknown_topic",
      "unknown topic classification"
    );

    for (const kind of ["response", "request", "command", "notice", "error"]) {
      sendJson(socket, { Topic: `sdcp/${kind}/${SYNTHETIC_MAINBOARD_ID}`, Cmd: 999 });
      await waitFor(
        () => transport.view().lastInboundDisposition === "ignored_forbidden_topic",
        `${kind} topic classification`
      );
      sendJson(socket, { Topic: `sdcp/unknown-${kind}/${SYNTHETIC_MAINBOARD_ID}` });
      await waitFor(
        () => transport.view().lastInboundDisposition === "ignored_unknown_topic",
        `post-${kind} unknown topic classification`
      );
    }

    socket.send("ping");
    await waitFor(
      () => transport.view().lastInboundDisposition === "ignored_heartbeat",
      "heartbeat classification"
    );

    socket.send("x".repeat(513));
    await waitFor(
      () => transport.view().lastInboundDisposition === "rejected_oversized_message",
      "decoded message size rejection"
    );
    assert.equal(transport.view().phase, "invalid");

    socket.send(Buffer.from("synthetic-binary"), { binary: true });
    await waitFor(
      () => transport.view().lastInboundDisposition === "rejected_binary_frame",
      "binary frame rejection"
    );
    assert.equal(transport.view().phase, "invalid");

    sendJson(socket, statusMessage());
    sendJson(socket, attributesMessage());
    await waitFor(() => transport.view().phase === "ready", "recovery after rejected input");
    assert.equal(fixture.clientMessages.length, 0);
    assert.doesNotMatch(JSON.stringify(transport.view()), /MUST_NOT_ESCAPE|Cmd|999/);
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("frame-level maxPayload closes an oversized connection without exposing frame data", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  const transport = transportFor(fixture.endpoint, scheduler, {
    limits: {
      maxFrameBytes: 256,
      maxDecodedMessageBytes: 128,
      connectionTimeoutMs: 1_000
    }
  });
  try {
    transport.start();
    await waitFor(() => fixture.connections.length === 1, "frame limit connection");
    fixture.connections[0]?.send("FRAME_SECRET".repeat(40));
    await waitFor(() => transport.view().phase === "reconnecting", "oversized frame close");
    assert.doesNotMatch(JSON.stringify(transport.view()), /FRAME_SECRET/);
    assert.deepEqual(scheduler.pendingDelays(), [100]);
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("HTTP redirects are rejected and never followed to another loopback WebSocket server", async () => {
  const target = await syntheticWebSocketFixture();
  const redirector = await rejectingUpgradeFixture(target.endpoint);
  const scheduler = new ManualScheduler();
  const transport = transportFor(redirector.endpoint, scheduler);
  try {
    transport.start();
    await waitFor(() => redirector.requestCount === 1, "redirect response");
    await waitFor(() => transport.view().phase === "reconnecting", "redirect rejection");
    assert.equal(target.connections.length, 0);
    assert.deepEqual(scheduler.pendingDelays(), [100]);
  } finally {
    await transport.stop();
    await redirector.close();
    await target.close();
  }
});

test("normalization failure preserves the last valid snapshot for safe disconnect retention", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  const transport = transportFor(fixture.endpoint, scheduler);
  try {
    transport.start();
    await waitFor(() => fixture.connections.length === 1, "normalization safety connection");
    const socket = fixture.connections[0] as WebSocket;
    sendJson(socket, statusMessage());
    sendJson(socket, attributesMessage());
    await waitFor(() => transport.view().phase === "ready", "initial valid snapshot");

    scheduler.advanceBy(1);
    sendJson(socket, attributesMessage({
      Attributes: {
        Name: "RAW-INCOMPLETE-MARKER",
        MainboardID: "RAW-MAINBOARD-MARKER"
      }
    }));
    await waitFor(() => transport.view().phase === "invalid", "normalization failure");
    assert.equal(transport.view().lastInboundDisposition, "rejected_normalization");
    assert.equal(transport.view().dashboardSourceView.currentSnapshot, undefined);
    assert.doesNotMatch(JSON.stringify(transport.view()), /RAW-INCOMPLETE|RAW-MAINBOARD/);

    socket.close(1011, "synthetic unexpected close");
    await waitFor(() => transport.view().phase === "reconnecting", "post-failure reconnect state");
    const retained = transport.view().dashboardSourceView.retainedSnapshot;
    assert.equal(retained?.retentionReason, "disconnected");
    assert.equal(retained?.snapshot.displayName, "Synthetic Stage 6 Printer");
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("unexpected remote close reconnects deterministically with a fresh isolated session", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  const transport = transportFor(fixture.endpoint, scheduler);
  try {
    transport.start();
    await waitFor(() => fixture.connections.length === 1, "first reconnect connection");
    const first = fixture.connections[0] as WebSocket;
    sendJson(first, statusMessage());
    sendJson(first, attributesMessage());
    await waitFor(() => transport.view().phase === "ready", "first ready session");

    first.close(1011, "synthetic remote close");
    await waitFor(() => transport.view().phase === "reconnecting", "scheduled reconnect");
    assert.equal(transport.view().reconnectAttempt, 1);
    assert.equal(
      transport.view().dashboardSourceView.retainedSnapshot?.retentionReason,
      "disconnected"
    );
    assert.deepEqual(scheduler.pendingDelays(), [100]);

    assert.equal(scheduler.runNext(), 100);
    await waitFor(() => fixture.connections.length === 2, "second reconnect connection");
    await waitFor(() => transport.view().phase === "waiting", "fresh session waiting state");
    assert.equal(transport.view().dashboardSourceView.currentSnapshot, undefined);
    assert.equal(transport.view().dashboardSourceView.retainedSnapshot, undefined);

    const second = fixture.connections[1] as WebSocket;
    sendJson(second, attributesMessage());
    await waitFor(
      () => transport.view().lastInboundDisposition === "attributes",
      "new-session attributes"
    );
    assert.equal(transport.view().phase, "waiting");
    sendJson(second, statusMessage());
    await waitFor(() => transport.view().phase === "ready", "new-session readiness");
    assert.equal(fixture.clientMessages.length, 0);
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("a repeated session ID fails closed without creating another reconnect loop", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  const transport = transportFor(fixture.endpoint, scheduler, {
    sessionIdFactory: () => "synthetic-repeated-session"
  });
  try {
    transport.start();
    await waitFor(() => fixture.connections.length === 1, "first repeated-ID connection");
    await waitFor(() => transport.view().phase === "waiting", "first repeated-ID session");
    fixture.connections[0]?.close(1011, "synthetic reconnect trigger");
    await waitFor(() => transport.view().phase === "reconnecting", "repeated-ID reconnect");
    scheduler.runNext();
    await waitFor(() => fixture.connections.length === 2, "second repeated-ID connection");
    await waitFor(() => transport.view().phase === "invalid", "repeated session rejection");

    assert.equal(transport.view().issue, "session_id_invalid");
    assert.equal(transport.view().connectionState, "disconnected");
    assert.deepEqual(scheduler.pendingDelays(), []);
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("backoff caps, enforces the reconnect attempt limit, and never opens parallel sockets", async () => {
  const fixture = await rejectingUpgradeFixture();
  const scheduler = new ManualScheduler();
  const transport = transportFor(fixture.endpoint, scheduler, {
    reconnect: {
      attemptLimit: 3,
      baseDelayMs: 100,
      maximumDelayMs: 250,
      resetAfterStableMs: 1_000
    }
  });
  try {
    transport.start();
    await waitFor(() => transport.view().phase === "reconnecting", "first failed connection");
    assert.deepEqual(scheduler.pendingDelays(), [100]);
    scheduler.runNext();
    await waitFor(() => fixture.requestCount === 2, "second failed connection");
    await waitFor(() => scheduler.pendingDelays()[0] === 200, "second backoff");
    scheduler.runNext();
    await waitFor(() => fixture.requestCount === 3, "third failed connection");
    await waitFor(() => scheduler.pendingDelays()[0] === 250, "capped backoff");
    scheduler.runNext();
    await waitFor(() => fixture.requestCount === 4, "final failed connection");
    await waitFor(() => transport.view().phase === "disconnected", "attempt limit state");

    assert.equal(transport.view().issue, "attempt_limit_reached");
    assert.equal(transport.view().reconnectAttempt, 3);
    assert.deepEqual(scheduler.pendingDelays(), []);
    assert.equal(fixture.maxParallel, 1);
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("a stable connection resets the consecutive reconnect counter", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  const transport = transportFor(fixture.endpoint, scheduler);
  try {
    transport.start();
    await waitFor(() => fixture.connections.length === 1, "initial stable-reset connection");
    fixture.connections[0]?.close(1011, "synthetic short connection");
    await waitFor(() => transport.view().phase === "reconnecting", "first reconnect schedule");
    scheduler.runNext();
    await waitFor(() => fixture.connections.length === 2, "stable reconnect connection");
    await waitFor(() => transport.view().phase === "waiting", "stable reconnect open");
    assert.equal(transport.view().reconnectAttempt, 1);

    scheduler.advanceBy(999);
    assert.equal(transport.view().reconnectAttempt, 1);
    scheduler.advanceBy(1);
    assert.equal(transport.view().reconnectAttempt, 0);

    fixture.connections[1]?.close(1011, "synthetic post-stable close");
    await waitFor(() => transport.view().phase === "reconnecting", "post-stable reconnect");
    assert.equal(transport.view().reconnectAttempt, 1);
    assert.deepEqual(scheduler.pendingDelays(), [100]);
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("stop is idempotent during connection and permanently suppresses pending backoff", async () => {
  const connectionFixture = await syntheticWebSocketFixture();
  const connectionScheduler = new ManualScheduler();
  const connecting = transportFor(connectionFixture.endpoint, connectionScheduler);
  connecting.start();
  assert.equal(connecting.view().phase, "connecting");
  const firstStop = connecting.stop();
  const secondStop = connecting.stop();
  assert.equal(firstStop, secondStop);
  await firstStop;
  assert.equal(connecting.view().phase, "stopped");
  assert.deepEqual(connectionScheduler.pendingDelays(), []);
  assert.throws(() => connecting.start(), /cannot be restarted/);
  await connectionFixture.close();

  const backoffFixture = await rejectingUpgradeFixture();
  const backoffScheduler = new ManualScheduler();
  const backingOff = transportFor(backoffFixture.endpoint, backoffScheduler);
  try {
    backingOff.start();
    await waitFor(() => backingOff.view().phase === "reconnecting", "pending backoff");
    const requestsBeforeStop = backoffFixture.requestCount;
    await backingOff.stop();
    assert.equal(backingOff.view().phase, "stopped");
    assert.deepEqual(backoffScheduler.pendingDelays(), []);
    backoffScheduler.runAll();
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    assert.equal(backoffFixture.requestCount, requestsBeforeStop);
  } finally {
    await stopAndClose(backingOff, backoffFixture);
  }
});

test("protocol control frames may auto-pong but no application message is ever emitted", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  const transport = transportFor(fixture.endpoint, scheduler);
  try {
    transport.start();
    await waitFor(() => fixture.connections.length === 1, "control-frame connection");
    const socket = fixture.connections[0] as WebSocket;
    let pongCount = 0;
    socket.on("pong", () => { pongCount += 1; });
    socket.ping("synthetic-control-frame");
    await waitFor(() => pongCount === 1, "automatic protocol pong");
    assert.equal(fixture.clientMessages.length, 0);
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("sanitized views expose no endpoint, raw frame, session ID, or Mainboard identity", async () => {
  const fixture = await syntheticWebSocketFixture();
  const scheduler = new ManualScheduler();
  const secretSession = "SYNTHETIC-PRIVATE-SESSION-ID";
  const transport = transportFor(fixture.endpoint, scheduler, {
    sessionIdFactory: () => secretSession
  });
  try {
    transport.start();
    await waitFor(() => fixture.connections.length === 1, "sanitization connection");
    const socket = fixture.connections[0] as WebSocket;
    sendJson(socket, statusMessage({ RawPayloadMarker: "RAW-STATUS-MARKER" }));
    sendJson(socket, attributesMessage({ RawPayloadMarker: "RAW-ATTRIBUTES-MARKER" }));
    await waitFor(() => transport.view().phase === "ready", "sanitized ready view");
    const serialized = JSON.stringify(transport.view());
    assert.doesNotMatch(serialized, /127\.0\.0\.1|websocket/);
    assert.ok(!serialized.includes(secretSession));
    assert.ok(!serialized.includes(SYNTHETIC_MAINBOARD_ID));
    assert.doesNotMatch(serialized, /RAW-STATUS|RAW-ATTRIBUTES/);
  } finally {
    await stopAndClose(transport, fixture);
  }
});

test("HTTP source projection delegates runtime selection without importing transport internals", async () => {
  const source = await readFile(resolve("server/app.ts"), "utf8");
  assert.doesNotMatch(source, /sdcp-websocket-transport|createSdcpWebSocketTransport/);
  assert.match(source, /createSimulatorDashboardSource/);
  assert.match(source, /runtime\.printerViews/);
});
