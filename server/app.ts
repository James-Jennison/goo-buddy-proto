import { readFile } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import {
  createSimulatorDashboardSource,
  getDashboardSourceView
} from "./dashboard-source.js";

const webRoot = fileURLToPath(new URL("../../web/", import.meta.url));

function respond(response: ServerResponse, status: number, contentType: string, body: string): void {
  response.writeHead(status, {
    "content-type": contentType,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(body);
}

export function createGooBuddyServer(): Server {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/healthz") {
      respond(
        response,
        200,
        "application/json; charset=utf-8",
        JSON.stringify({ status: "ok", mode: "simulator" })
      );
      return;
    }

    if (request.method === "GET" && request.url === "/api/v1/printers") {
      const source = await createSimulatorDashboardSource();
      const view = getDashboardSourceView(source);
      respond(
        response,
        200,
        "application/json; charset=utf-8",
        JSON.stringify({ printers: [view] })
      );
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

    if (request.method === "GET" && request.url === "/dashboard.js") {
      respond(
        response,
        200,
        "text/javascript; charset=utf-8",
        await readFile(`${webRoot}/dashboard.js`, "utf8")
      );
      return;
    }

    if (request.method === "GET" && request.url === "/styles.css") {
      respond(response, 200, "text/css; charset=utf-8", await readFile(`${webRoot}/styles.css`, "utf8"));
      return;
    }

    respond(response, 404, "application/json; charset=utf-8", JSON.stringify({ error: "not_found" }));
  });
}
