import { describe, expect, it } from "vitest";
import { defaultConnectors } from "../../../src/connectors";

describe("MangaDex registration", () => {
  it("is registered by default and can be switched off", () => {
    expect(defaultConnectors({}).map((c) => c.source.id)).toContain("mangadex");
    expect(defaultConnectors({ GLOBAL_READER_MANGADEX: "0" }).map((c) => c.source.id)).not.toContain("mangadex");
  });
});
