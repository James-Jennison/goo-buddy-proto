import { createGooBuddyServer } from "./app.js";

const host = process.env.GOO_BUDDY_HOST ?? "127.0.0.1";
const port = Number.parseInt(process.env.GOO_BUDDY_PORT ?? "3080", 10);
export const server = createGooBuddyServer();

if (process.env.NODE_ENV !== "test") {
  server.listen(port, host, () => {
    console.log(`Goo Buddy simulator listening at http://${host}:${port}`);
  });
}
