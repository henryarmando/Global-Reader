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
  mediaType: "Comic",
  releases: { listingId: "lamplight-gazette", language: "en" },
});

// "Signal Fire" has External Releases, read only on an official platform.
describeConnectorContract("stand-in (External Releases)", {
  connector: () => createStandInConnector(),
  query: "signal fire",
  expectedListingId: "signal-fire",
  mediaType: "Manga",
  releases: { listingId: "signal-fire", language: "en" },
});

// "The Clockwork Courier" is a Comic.
describeConnectorContract("stand-in (Comic)", {
  connector: () => createStandInConnector(),
  query: "clockwork courier",
  expectedListingId: "clockwork-courier",
  mediaType: "Comic",
  releases: { listingId: "clockwork-courier", language: "en" },
});
