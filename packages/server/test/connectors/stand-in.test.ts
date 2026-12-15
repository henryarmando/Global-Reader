import { createStandInConnector } from "../../src/index";
import { describeConnectorContract } from "./contract";

// The stand-in's catalogue.json plays the part of its saved responses.
describeConnectorContract("stand-in", {
  connector: () => createStandInConnector(),
  query: "magus",
  expectedListingId: "magus-manga",
  mediaType: "Manga",
  releases: { listingId: "magus-manga", language: "en" },
});

// A Title whose Chapters come as comic book archives (CBZ).
describeConnectorContract("stand-in (CBZ Chapters)", {
  connector: () => createStandInConnector(),
  query: "lamplight gazette",
  expectedListingId: "lamplight-gazette",
  mediaType: "Manga",
  releases: { listingId: "lamplight-gazette", language: "en" },
});
