// The requests the Wikisource Connector makes, one builder each, shared with the
// recorder of its saved responses so tests replay exactly what the Connector asks for.

/** A generic, honest User-Agent: names the app, never the person running it. */
export const WIKISOURCE_USER_AGENT = "GlobalReader/0.1 (personal reading app)";

/**
 * Wikimedia's User-Agent policy asks clients to give a way to contact them. Only
 * when the user sets one (GLOBAL_READER_CONTACT) is it added; nothing personal by default.
 */
export function wikisourceUserAgent(contact?: string): string {
  const clean = contact?.replace(/[\r\n()]/g, " ").trim();
  return clean ? `GlobalReader/0.1 (personal reading app; ${clean})` : WIKISOURCE_USER_AGENT;
}

function api(lang: string, params: Record<string, string>): string {
  const query = new URLSearchParams({ action: "query", format: "json", formatversion: "2", maxlag: "5", ...params });
  return `https://${lang}.wikisource.org/w/api.php?${query}`;
}

export const wikisourceUrls = {
  /** Full-text search of the main namespace; titles only. */
  search: (lang: string, text: string) =>
    api(lang, { list: "search", srsearch: text, srnamespace: "0", srlimit: "50", srprop: "" }),
  /** Up to 50 works with their wikitext (for the {{header}}), categories, badges and dates. */
  works: (lang: string, titles: string[]) =>
    api(lang, {
      titles: titles.join("|"),
      redirects: "1",
      prop: "revisions|categories|pageprops|info",
      rvprop: "content|timestamp",
      rvslots: "main",
      cllimit: "max",
    }),
  /** The categories of the Index pages (scans) works are transcluded from. */
  indexes: (lang: string, titles: string[]) =>
    api(lang, { titles: titles.join("|"), prop: "categories", cllimit: "max" }),
  /** ws-export's EPUB 3 of a whole work. */
  epub: (lang: string, title: string) =>
    `https://ws-export.wmcloud.org/?${new URLSearchParams({ lang, page: title, format: "epub-3" })}`,
};
