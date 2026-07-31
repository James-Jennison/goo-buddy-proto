import { createServer, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { SimulatedCentauriDriver } from "./simulator.js";

const host = process.env.GOO_BUDDY_HOST ?? "127.0.0.1";
const port = Number.parseInt(process.env.GOO_BUDDY_PORT ?? "3080", 10);
const driver = new SimulatedCentauriDriver();
const webRoot = fileURLToPath(new URL("../../web/", import.meta.url));

function respond(response: ServerResponse, status: number, contentType: string, body: string): void {
  response.writeHead(status, {
    "content-type": contentType,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(body);
}

export const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/healthz") {
    respond(response, 200, "application/json; charset=utf-8", JSON.stringify({ status: "ok", mode: "simulator" }));
    return;
  }

  if (request.method === "GET" && request.url === "/api/v1/printers") {
    const snapshot = await driver.snapshot();
    respond(response, 200, "application/json; charset=utf-8", JSON.stringify({ printers: [snapshot] }));
    return;
  }

  if (request.method === "GET" && (request.url === "/" || request.url === "/index.html")) {
    respond(response, 200, "text/html; charset=utf-8", await readFile(`${webRoot}/index.html`, "utf8"));
    return;
  }

  if (request.method === "GET" && request.url === "/app.js") {
    respond(response, 200, "text/javascript; charset=utf-8", await readFile(`${webRoot}/app.js`, "utf8"));
    return;
  }

  respond(response, 404, "application/json; charset=utf-8", JSON.stringify({ error: "not_found" }));
});

if (process.env.NODE_ENV !== "test") {
  server.listen(port, host, () => {
    console.log(`Goo Buddy simulator listening at http://${host}:${port}`);
  });
}
