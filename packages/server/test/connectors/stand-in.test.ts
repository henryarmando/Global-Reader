import { createStandInConnector } from "../../src/connectors/stand-in";
import { describeConnectorContract } from "./contract";

// The stand-in's catalogue.json plays the part of its saved responses.
describeConnectorContract("stand-in", {
  connector: () => createStandInConnector(),
  query: "magus",
  expectedListingId: "magus-manga",
  mediaType: "Manga",
  releases: { listingId: "magus-manga", language: "en" },
});
