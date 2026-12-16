// What the tests ask the Open Library Connector; record.ts runs these against the live sites.
import type { Connector } from "../../../src/connectors/connector";

/** The date the saved responses were recorded, which sets the public-domain cut-off year. */
export const RECORDED_ON = new Date("2026-12-16T12:00:00Z");

/** A public scan from the University of Toronto's copy, with an EPUB, PDF and OCR text. */
export const TORONTO_SCAN = "draculabr00stokuoft";
/** An Internet Archive scan whose files include an LCP-encrypted EPUB beside the open one. */
export const LCP_SCAN = "dracula0000bram_u0d5";
/** A lending-library scan (inlibrary, printdisabled): its open files are private, the rest DRM. */
export const BORROW_ONLY_SCAN = "dracula0000stok_g6d6";

export const SCENARIOS: Record<string, (c: Connector) => Promise<unknown>> = {
  "search dracula": (c) => c.search({ text: "dracula" }),
  "search frankenstein": (c) => c.search({ text: "frankenstein" }),
  "search no match": (c) => c.search({ text: "qwxzvbnm" }),
  "details OL85892W": (c) => c.getListingDetails("OL85892W"),
  "details OL46717222W": (c) => c.getListingDetails("OL46717222W"),
  "releases OL85892W": (c) => c.getReleases("OL85892W"),
  "releases OL46717222W": (c) => c.getReleases("OL46717222W"),
  "content toronto": (c) => c.getReleaseContent(TORONTO_SCAN),
  "content lcp": (c) => c.getReleaseContent(LCP_SCAN),
  "content borrow-only": (c) => c.getReleaseContent(BORROW_ONLY_SCAN),
};
