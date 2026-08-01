import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { createSimulatorDashboardSource, getDashboardSourceView } from "./dashboard-source.js";
import type { GooBuddyRuntime, SetupActionResult } from "./runtime.js";

const webRoot = fileURLToPath(new URL("../../web/", import.meta.url));
const MAX_SETUP_BODY_BYTES = 8 * 1024;

export interface GooBuddyServerOptions {
  readonly runtime?: GooBuddyRuntime;
  readonly csrfToken?: string;
}

function responseHeaders(contentType: string): Record<string, string> {
  return {
    "content-type": contentType,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  };
}

function respond(response: ServerResponse, status: number, contentType: string, body: string): void {
  response.writeHead(status, responseHeaders(contentType));
  response.end(body);
}

function respondJson(response: ServerResponse, status: number, body: unknown): void {
  respond(response, status, "application/json; charset=utf-8", JSON.stringify(body));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(record).sort();
  return actual.length === keys.length && actual.every((key, index) => key === [...keys].sort()[index]);
}

function safeTokenEqual(actual: string | undefined, expected: string): boolean {
  if (actual === undefined) return false;
  const actualBytes = Buffer.from(actual, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return actualBytes.byteLength === expectedBytes.byteLength && timingSafeEqual(actualBytes, expectedBytes);
}

function isProtectedLoopbackRequest(request: IncomingMessage, csrfToken: string): boolean {
  const host = request.headers.host;
  const origin = request.headers.origin;
  if (typeof host !== "string" || typeof origin !== "string") return false;
  if (!/^(?:127\.0\.0\.1|localhost)(?::[1-9]\d{0,4})?$/u.test(host)) return false;
  if (origin !== `http://${host}`) return false;
  if (request.headers["sec-fetch-site"] !== undefined && request.headers["sec-fetch-site"] !== "same-origin") {
    return false;
  }
  if (!request.headers["content-type"]?.toLowerCase().startsWith("application/json")) return false;
  const csrfHeader = request.headers["x-goo-buddy-csrf"];
  return typeof csrfHeader === "string" && safeTokenEqual(csrfHeader, csrfToken);
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += bytes.byteLength;
    if (length > MAX_SETUP_BODY_BYTES) throw new RangeError("setup_body_too_large");
    chunks.push(bytes);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text === "" ? {} : JSON.parse(text);
}

function actionResponse(response: ServerResponse, result: SetupActionResult): void {
  respondJson(
    response,
    result.accepted ? 200 : 409,
    result.accepted ? result : { accepted: false, reason: result.reason, setup: result.setup }
  );
}

async function handleSetupMutation(
  request: IncomingMessage,
  response: ServerResponse,
  runtime: GooBuddyRuntime,
  csrfToken: string
): Promise<boolean> {
  if (request.method !== "POST" || request.url?.startsWith("/api/v1/setup/") !== true) return false;
  if (!isProtectedLoopbackRequest(request, csrfToken)) {
    request.resume();
    respondJson(response, 403, { error: "request_rejected" });
    return true;
  }

  let body: unknown;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    respondJson(response, error instanceof RangeError ? 413 : 400, { error: "invalid_request" });
    return true;
  }
  if (!isRecord(body)) {
    respondJson(response, 400, { error: "invalid_request" });
    return true;
  }

  switch (request.url) {
    case "/api/v1/setup/draft":
      if (!hasExactKeys(body, ["displayLabel", "ipv4Address"])) break;
      actionResponse(response, await runtime.saveDraft(body.displayLabel as string, body.ipv4Address as string));
      return true;
    case "/api/v1/setup/preview":
      if (!hasExactKeys(body, [])) break;
      actionResponse(response, await runtime.beginConfirmation());
      return true;
    case "/api/v1/setup/confirm":
      if (!hasExactKeys(body, [])) break;
      actionResponse(response, await runtime.confirmPending());
      return true;
    case "/api/v1/setup/enable":
      if (!hasExactKeys(body, [])) break;
      actionResponse(response, await runtime.enable());
      return true;
    case "/api/v1/setup/disable":
      if (!hasExactKeys(body, [])) break;
      actionResponse(response, await runtime.disable());
      return true;
    case "/api/v1/setup/revoke":
      if (!hasExactKeys(body, [])) break;
      actionResponse(response, await runtime.revoke());
      return true;
    case "/api/v1/setup/mode":
      if (!hasExactKeys(body, ["mode"])) break;
      actionResponse(response, await runtime.selectMode(body.mode as "simulator" | "authorized_printer"));
      return true;
    case "/api/v1/setup/reset":
      if (!hasExactKeys(body, [])) break;
      actionResponse(response, await runtime.resetAfterQuarantine());
      return true;
    default:
      return false;
  }
  respondJson(response, 400, { error: "invalid_request" });
  return true;
}

export function createGooBuddyServer(options: GooBuddyServerOptions = {}): Server {
  const csrfToken = options.csrfToken ?? randomBytes(32).toString("base64url");
  return createServer(async (request, response) => {
    try {
      if (request.method === "GET" && request.url === "/healthz") {
        respondJson(response, 200, {
          status: "ok",
          mode: options.runtime?.setupView().sourceMode ?? "simulator"
        });
        return;
      }

      if (request.method === "GET" && request.url === "/api/v1/printers") {
        const printers = options.runtime === undefined
          ? [getDashboardSourceView(await createSimulatorDashboardSource())]
          : await options.runtime.printerViews();
        respondJson(response, 200, { printers });
        return;
      }

      if (request.method === "GET" && request.url === "/api/v1/setup") {
        if (options.runtime === undefined) {
          respondJson(response, 503, { error: "setup_unavailable" });
          return;
        }
        respondJson(response, 200, { csrfToken, setup: options.runtime.setupView() });
        return;
      }

      if (options.runtime !== undefined && await handleSetupMutation(
        request,
        response,
        options.runtime,
        csrfToken
      )) {
        return;
      }

      if (request.method === "GET" && (request.url === "/" || request.url === "/index.html")) {
        respond(response, 200, "text/html; charset=utf-8", await readFile(`${webRoot}/index.html`, "utf8"));
        return;
      }

      const assets = new Map<string, readonly [string, string]>([
        ["/app.js", ["text/javascript; charset=utf-8", "app.js"]],
        ["/dashboard.js", ["text/javascript; charset=utf-8", "dashboard.js"]],
        ["/settings.js", ["text/javascript; charset=utf-8", "settings.js"]],
        ["/styles.css", ["text/css; charset=utf-8", "styles.css"]]
      ] as const);
      const asset = request.method === "GET" && request.url !== undefined
        ? assets.get(request.url)
        : undefined;
      if (asset !== undefined) {
        respond(response, 200, asset[0], await readFile(`${webRoot}/${asset[1]}`, "utf8"));
        return;
      }

      respondJson(response, 404, { error: "not_found" });
    } catch {
      if (!response.headersSent) respondJson(response, 500, { error: "internal_error" });
      else response.end();
    }
  });
}
