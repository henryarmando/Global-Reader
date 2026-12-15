// For tests whose state on the server must start empty every run: each test
// gets a server of its own, so nothing another test (or an earlier repeat)
// read, saved or set reaches it. The shared server can't give that: there is
// no way to un-mark a Chapter read, for example.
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
