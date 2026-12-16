// How the benchmark starts the server: the prebuilt bundle by default (as `npm start` does), or
// the TypeScript source through tsx to compare start times like-for-like with the baseline.
import { describe, expect, it } from "vitest";
import { serverLaunch } from "./server-launch";

describe("serverLaunch", () => {
  it("starts the prebuilt bundle by default, the way `npm start` does", () => {
    expect(serverLaunch("bundle")).toEqual({
      args: ["--enable-source-maps", "packages/server/dist/main.mjs"],
      description: "Real server (prebuilt bundle `packages/server/dist/main.mjs`, as `npm start`)",
    });
  });

  it("can start the TypeScript source through tsx, as the baseline did", () => {
    expect(serverLaunch("tsx")).toEqual({
      args: ["--import", "tsx", "packages/server/src/main.ts"],
      description: "Real server (`packages/server/src/main.ts` via tsx)",
    });
  });
});
