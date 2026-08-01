import { resolve } from "node:path";
import { createGooBuddyServer } from "./app.js";
import { AtomicConfigurationStore } from "./configuration-store.js";
import { GooBuddyRuntime } from "./runtime.js";

const host = process.env.GOO_BUDDY_HOST ?? "127.0.0.1";
const port = Number.parseInt(process.env.GOO_BUDDY_PORT ?? "3080", 10);
const dataDirectory = resolve(process.env.GOO_BUDDY_DATA_DIR ?? "data");
const runtime = await GooBuddyRuntime.create({
  store: new AtomicConfigurationStore(dataDirectory)
});
export const server = createGooBuddyServer({ runtime });

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  await new Promise<void>((resolveClose) => {
    if (!server.listening) return resolveClose();
    server.close(() => resolveClose());
  });
  await runtime.shutdown();
}

if (process.env.NODE_ENV !== "test") {
  server.listen(port, host, () => {
    console.log(`Goo Buddy listening at http://${host}:${port}`);
  });
  process.once("SIGINT", () => { void shutdown().finally(() => process.exit(0)); });
  process.once("SIGTERM", () => { void shutdown().finally(() => process.exit(0)); });
}
