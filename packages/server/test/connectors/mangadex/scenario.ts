// The real MangaDex data the saved responses cover, and the calls that
// record them (see record.ts). Tests use only what these calls saved.
import type { Connector } from "../../../src/index";

export const MAGUS_QUERY = "ancient magus bride";
/** The Ancient Magus' Bride (manga), id on MangaDex. */
export const MAGUS_BRIDE = "195023bf-cf9a-4772-94ef-09dd6eddea84";
/** Solo Leveling (manhwa); its main title is romanized Korean, not English. */
export const SOLO_LEVELING_QUERY = "solo leveling";

/** Chainsaw Man (manga): licensed, so many English chapters link out to MANGA Plus or VIZ. */
export const CHAINSAW_MAN = "a77742b1-befd-49a4-bff5-1ad4e6b0ef7b";
export const CHAINSAW_MAN_QUERY = "chainsaw man";

/** Makes every Connector call the tests make, so each request gets saved. */
export async function runScenario(connector: Connector): Promise<void> {
  await connector.search({ text: MAGUS_QUERY });
  await connector.search({ text: MAGUS_QUERY, mediaTypes: ["Manga"] });
  await connector.search({ text: MAGUS_QUERY, contentRatings: ["Safe"] });
  await connector.search({ text: SOLO_LEVELING_QUERY, mediaTypes: ["Manhwa"], contentRatings: ["Safe"] });
  const details = await connector.getListingDetails(MAGUS_BRIDE);
  await connector.fetchImage!(details.coverUrl!);
  const releases = await connector.getReleases(MAGUS_BRIDE, { languages: ["en"] });
  const content = await connector.getReleaseContent(releases[0]!.id);
  if (content.kind === "image") await connector.fetchImage!(content.pages[0]!.url);

  // External Releases: the contract suite run on Chainsaw Man, and asking for an external chapter's content.
  await connector.search({ text: CHAINSAW_MAN_QUERY });
  await connector.search({ text: CHAINSAW_MAN_QUERY, mediaTypes: ["Manga"] });
  await connector.search({ text: CHAINSAW_MAN_QUERY, contentRatings: ["Safe"] });
  await connector.getListingDetails(CHAINSAW_MAN);
  const chainsaw = await connector.getReleases(CHAINSAW_MAN, { languages: ["en"] });
  await connector.getReleaseContent(chainsaw.find((r) => !r.external)!.id);
  for (const external of [chainsaw.find((r) => r.external), chainsaw.find((r) => r.external?.platform === "MANGA Plus")]) {
    await connector.getReleaseContent(external!.id).catch(() => {});
  }
}
