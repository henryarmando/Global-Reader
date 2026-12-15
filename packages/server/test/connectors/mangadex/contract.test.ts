import { createMangaDexConnector } from "../../../src/connectors/mangadex";
import { describeConnectorContract } from "../contract";
import { MAGUS_BRIDE, MAGUS_QUERY } from "./scenario";
import { replayFetch } from "./replay";

describeConnectorContract("MangaDex", {
  connector: () => createMangaDexConnector({ fetch: replayFetch().fetch }),
  query: MAGUS_QUERY,
  expectedListingId: MAGUS_BRIDE,
  mediaType: "Manga",
  releases: { listingId: MAGUS_BRIDE, language: "en" },
});
