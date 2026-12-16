import { createMangaDexConnector } from "../../../src/index";
import { describeConnectorContract } from "../contract";
import { CHAINSAW_MAN, CHAINSAW_MAN_QUERY, MAGUS_BRIDE, MAGUS_QUERY } from "./scenario";
import { replayFetch } from "./replay";

describeConnectorContract("MangaDex", {
  connector: () => createMangaDexConnector({ fetch: replayFetch().fetch }),
  query: MAGUS_QUERY,
  expectedListingId: MAGUS_BRIDE,
  mediaType: "Manga",
  releases: { listingId: MAGUS_BRIDE, language: "en" },
});

// A licensed series whose English chapters are mostly External Releases (MANGA Plus, VIZ).
describeConnectorContract("MangaDex (External Releases)", {
  connector: () => createMangaDexConnector({ fetch: replayFetch().fetch }),
  query: CHAINSAW_MAN_QUERY,
  expectedListingId: CHAINSAW_MAN,
  mediaType: "Manga",
  releases: { listingId: CHAINSAW_MAN, language: "en" },
});
