// Every browser test imports `test` from here: each test gets a server of its
// own on a free port, so nothing another test (or an earlier repeat) read,
// saved or set reaches it. A shared server can't give that: there is no way to
// un-mark a Chapter read, for example. The origin changes with the port, so
// browser storage (downloads, the device token) starts empty too.
import { test as base } from "@playwright/test";
import { startServer } from "./server";

export const test = base.extend({
  baseURL: async ({}, use) => {
    const server = await startServer(0);
    await use(server.url);
    await server.close();
  },
});
export { expect } from "@playwright/test";
