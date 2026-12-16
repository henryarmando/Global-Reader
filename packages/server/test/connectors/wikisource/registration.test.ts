import { describe, expect, it } from "vitest";
import { defaultConnectors } from "../../../src/index";

describe("Wikisource registration", () => {
  it("is registered by default and can be switched off", () => {
    expect(defaultConnectors({}).map((c) => c.source.id)).toContain("wikisource");
    expect(defaultConnectors({ GLOBAL_READER_WIKISOURCE: "0" }).map((c) => c.source.id)).not.toContain("wikisource");
  });
});
