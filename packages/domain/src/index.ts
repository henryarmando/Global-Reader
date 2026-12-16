// The Global Reader domain model. Every term here is defined in GLOSSARY.md;
// the shapes that belong to one term are named after it (ReadingLocation is
// the location part of a Reading Position, ChapterListRow a row of the Chapter
// List, LibraryTitle what a Library Item shows of its Title).

// ---- Works and where they come from ----

export const MEDIA_TYPES = ["Book", "Light Novel", "Manga", "Manhwa", "Manhua", "Comic"] as const;
/** The kind of a Title. */
export type MediaType = (typeof MEDIA_TYPES)[number];

export const CONTENT_RATINGS = ["Safe", "Suggestive", "Erotica", "Pornographic"] as const;
/** A Title's maturity level. */
export type ContentRating = (typeof CONTENT_RATINGS)[number];

/** A site or repository that offers Titles, such as MangaDex or Project Gutenberg. */
export interface Source {
  /** Stable machine id, e.g. "mangadex". */
  id: string;
  /** Display name, e.g. "MangaDex". */
  name: string;
  /** Where to credit the Source. */
  homepage?: string;
}

/** The app's one shared list of Genres. Each Connector maps its Source's own tags onto it and drops the rest. */
export const GENRES = [
  "Action",
  "Adventure",
  "Biography",
  "Boys' Love",
  "Children's",
  "Comedy",
  "Crime",
  "Drama",
  "Fantasy",
  "Girls' Love",
  "Historical",
  "Horror",
  "Isekai",
  "Literary Fiction",
  "Magical Girls",
  "Mecha",
  "Medical",
  "Mystery",
  "Mythology",
  "Nonfiction",
  "Philosophical",
  "Poetry",
  "Psychological",
  "Romance",
  "Science Fiction",
  "Short Stories",
  "Slice of Life",
  "Spirituality",
  "Sports",
  "Superhero",
  "Thriller",
  "Tragedy",
  "Travel",
  "Wuxia",
] as const;
/** A label from the app's one shared list; each Source's own tags are mapped onto it. */
export type Genre = (typeof GENRES)[number];

/** Whether a label is on the shared Genre list. */
export function isGenre(label: string): label is Genre {
  return (GENRES as readonly string[]).includes(label);
}

export type PublicationStatus = "Ongoing" | "Completed" | "Hiatus" | "Cancelled" | "Unknown";

/** One Title's entry on one Source. */
export interface Listing {
  /** Id of the Listing on its Source, unique within that Source. */
  id: string;
  sourceId: Source["id"];
  title: string;
  mediaType: MediaType;
  authors: string[];
  /** URL or data: URL of the cover image, if the Source has one. */
  coverUrl?: string;
  contentRating: ContentRating;
  /** Other names of the Title on this Source, when its search answer includes them. */
  alternateTitles?: string[];
  /** The most recent Chapter this Source has, when its search answer includes it. */
  latestChapter?: LatestChapter;
  /** Whether the Title is still coming out, when its search answer includes it. */
  status?: PublicationStatus;
  /**
   * The languages the Source may have Releases of it in (readable here or External), when its
   * search answer says: it has none in any other language. A Source may list a language it has
   * no readable Release in, never the other way round.
   */
  languages?: string[];
}

/** The most recent Chapter a Listing has a Release for. */
export interface LatestChapter {
  number?: ChapterNumber;
  /** ISO 8601 date-time of its newest Release. */
  publishedAt: string;
}

/** A Listing with the full metadata its Source knows. */
export interface ListingDetails extends Listing {
  alternateTitles: string[];
  description?: string;
  genres: Genre[];
  status: PublicationStatus;
}

/** One work in one Media Type, combined from one or more Listings. */
export interface Title {
  /** Stable id the server gives a Title when it first finds it; it outlives changes in which Sources answer. */
  id: string;
  title: string;
  mediaType: MediaType;
  authors: string[];
  coverUrl?: string;
  contentRating: ContentRating;
  /** The most recent Chapter any of its Sources has. */
  latestChapter?: LatestChapter;
  /** Whether it is still coming out, from the first of its Listings that knows. */
  status: PublicationStatus;
  /** Its Listings, one per Source, the Source with the most recent Chapter first. */
  listings: Listing[];
  /**
   * Whether it has a Chapter readable in my languages, as search can tell without asking its
   * Sources for more: false when it has nothing to read in them, true when a Chapter List kept
   * from before shows something to read, absent when search can't tell.
   */
  readableInMyLanguages?: boolean;
}

/** Content Ratings hidden unless the reader's preference shows them. */
export const ADULT_CONTENT_RATINGS: readonly ContentRating[] = ["Suggestive", "Erotica", "Pornographic"];

// ---- Search ----

/**
 * Where one Source is in answering a search: "still-searching" once it has
 * taken longer than about 5 seconds, "unavailable" when it failed.
 */
export type SourceSearchState = "searching" | "still-searching" | "answered" | "unavailable";

/** A snapshot of a search in progress, sent each time a Source's state changes. */
export interface SearchProgress {
  sources: { source: Source; state: SourceSearchState }[];
  titles: Title[];
  /** True once every Source has answered or failed. */
  done: boolean;
}

/** What the Title page shows: a Title's details merged across its Listings. */
export interface TitleDetails {
  title: string;
  mediaType: MediaType;
  coverUrl?: string;
  description?: string;
  authors: string[];
  alternateTitles: string[];
  genres: Genre[];
  status: PublicationStatus;
  contentRating: ContentRating;
  /** The Sources that list this Title, each with its Listing id. */
  sources: { source: Source; listingId: Listing["id"] }[];
  /** Sources of the Title that didn't answer just now, so their details are missing. */
  unavailableSources: Source[];
}

// ---- Chapters and releases ----

/** A Chapter number; may be a decimal such as 45.5. Absent for one-shots and extras. */
export type ChapterNumber = number;

/** A fan team that translates and publishes Releases. */
export interface ScanlationGroup {
  id: string;
  name: string;
}

/** A numbered group of Chapters. */
export interface Volume {
  number: number;
}

/** A numbered part of a Title. */
export interface Chapter {
  number?: ChapterNumber;
  volume?: Volume["number"];
  title?: string;
}

/** One Chapter as published by one Scanlation Group, in one language, on one Source. */
export interface Release {
  id: string;
  sourceId: Source["id"];
  listingId: Listing["id"];
  chapter: Chapter;
  /** BCP 47 language tag, e.g. "en". */
  language: string;
  scanlationGroup?: ScanlationGroup;
  /** ISO 8601 date-time. */
  publishedAt: string;
  /**
   * Set on an External Release: it is read only on this official platform, so
   * it has no content here, can't be downloaded, and opens the platform's page.
   */
  external?: ExternalLink;
}

/** Where an External Release is read: an official platform's page for the Chapter. */
export interface ExternalLink {
  /** The platform's name, credited wherever the Release is shown, e.g. "MANGA Plus". */
  platform: string;
  /** The Chapter's page on the platform (https). */
  url: string;
}

/** Whether a Release is an External Release, read only on an official platform. */
export function isExternal(release: Pick<Release, "external">): release is Release & { external: ExternalLink } {
  return release.external !== undefined;
}

/** Content of an Image Chapter: ordered page images. */
export interface ImageChapterContent {
  kind: "image";
  pages: { url: string; width?: number; height?: number }[];
}

/** Content of a Text Chapter: one flowing text document. */
export interface TextChapterContent {
  kind: "text";
  format: "epub" | "pdf" | "text";
  url: string;
}

export type ReleaseContent = ImageChapterContent | TextChapterContent;

/** Names one Release: its id is unique only within its Source. */
export type ReleaseRef = Pick<Release, "sourceId" | "id">;

/** Whether two refs name the same Release. */
export function sameRelease(a: ReleaseRef, b: ReleaseRef): boolean {
  return a.sourceId === b.sourceId && a.id === b.id;
}

/** The files of a Release's content, in order: its pages, or its one text document. */
export function contentFiles(content: ReleaseContent): string[] {
  return content.kind === "image" ? content.pages.map((page) => page.url) : [content.url];
}

/** The same content with each file's URL swapped, by its index in `contentFiles`. */
export function withFileUrls<C extends ReleaseContent>(content: C, url: (index: number) => string): C {
  return content.kind === "image"
    ? { ...content, pages: content.pages.map((page, i) => ({ ...page, url: url(i) })) }
    : { ...content, url: url(0) };
}

/** A Chapter in the Chapter List that no Source has a Release for. */
export interface Gap {
  kind: "gap";
  number: ChapterNumber;
  /** The Volume the Gap falls in, when the Chapters on both sides agree on one. */
  volume?: Volume["number"];
  /**
   * True when the Chapter is only on an official platform while official links are hidden
   * (ADR 0007): not readable here, but not missing everywhere either.
   */
  officialOnly?: true;
}

export interface ChapterListRow {
  kind: "chapter";
  chapter: Chapter;
  chosen: Release;
  alternatives: Release[];
  /** True when the chosen Scanlation Group differs from the previous row's. */
  groupChanged: boolean;
  /** True once I have read this Chapter (reached its last page) in any of its Releases. */
  read: boolean;
}

/**
 * A Chapter in the Chapter List with no Release in my languages but with Releases in
 * others: shown so it doesn't vanish, never read, downloaded or offered as the next
 * Chapter, as it isn't readable in my languages.
 */
export interface OtherLanguageChapter {
  kind: "other-language";
  chapter: Chapter;
  /** The languages it has Releases in, as `languageCode` writes them ("pt-br"), so one can be added to mine. */
  languages: string[];
}

/** The ordered list of a Title's Chapters, merged across all its Listings. */
export type ChapterList = (ChapterListRow | OtherLanguageChapter | Gap)[];

// ---- Reading ----

export const TEXT_READER_MODES = ["paged", "scroll"] as const;
/** Turning pages, or one long scrolling column. */
export type TextReaderMode = (typeof TEXT_READER_MODES)[number];

export const TEXT_READER_FONTS = ["Literata", "Atkinson Hyperlegible", "Georgia", "System sans-serif"] as const;
export type TextReaderFont = (typeof TEXT_READER_FONTS)[number];

export const TEXT_READER_THEMES = ["light", "sepia", "dark"] as const;
export type TextReaderTheme = (typeof TEXT_READER_THEMES)[number];

/** The allowed range of each numeric text reader setting. */
export const TEXT_READER_LIMITS = {
  /** CSS pixels. */
  textSize: { min: 12, max: 40, step: 1 },
  /** A multiple of the text size. */
  lineSpacing: { min: 1, max: 2.5, step: 0.1 },
  /** Space on each side of the text, in multiples of the text size (em). */
  margins: { min: 0, max: 6, step: 0.5 },
} as const;

/** How Text Chapters are shown. */
export interface TextReaderSettings {
  mode: TextReaderMode;
  font: TextReaderFont;
  textSize: number;
  lineSpacing: number;
  margins: number;
  theme: TextReaderTheme;
}

export const DEFAULT_TEXT_READER_SETTINGS: TextReaderSettings = {
  mode: "paged",
  font: "Literata",
  textSize: 18,
  lineSpacing: 1.5,
  margins: 2,
  theme: "light",
};

export const SWIFT_READING_MODES = ["word", "sentence"] as const;
/** Swift Reading flashes one word at a time, or one whole sentence. */
export type SwiftReadingMode = (typeof SWIFT_READING_MODES)[number];

/** The pace Swift Reading can go at, in words per minute. */
export const SWIFT_READING_PACE = { min: 100, max: 1000, step: 10 } as const;

/** How Swift Reading flashes the text. */
export interface SwiftReadingSettings {
  mode: SwiftReadingMode;
  wordsPerMinute: number;
}

export const DEFAULT_SWIFT_READING_SETTINGS: SwiftReadingSettings = { mode: "word", wordsPerMinute: 300 };

/** The reader's settings, synced through the server. */
export interface Preferences {
  /** Show Titles rated Suggestive, Erotica or Pornographic in search. Off by default. */
  showAdultContent: boolean;
  /** The languages I read (BCP 47); the Chapter List shows Releases in these. */
  languages: string[];
  /** How the image reader lays out pages. */
  imageLayout: ImageLayout;
  /** Whether pages fill the reader's width or its height. */
  pageFit: PageFit;
  /** Turning a touch device to landscape shows a two-page spread in place of single pages. */
  spreadInLandscape: boolean;
  /** Page order chosen for a Title, by Title id; Titles not listed follow their Media Type. */
  readingDirections: Record<string, ReadingDirection>;
  /** Going on past a Chapter's last page in the image reader opens the next Chapter. On by default. */
  carryOnToNextChapter: boolean;
  /** How Text Chapters are shown. */
  textReader: TextReaderSettings;
  /** Swift Reading's pace and mode. */
  swiftReading: SwiftReadingSettings;
  /** How many Chapters after the one I'm reading are downloaded for offline reading; 0 is off. */
  autoDownloadNext: number;
  /**
   * Show External Releases (Chapters read only on an official platform) as links out.
   * Off by default (ADR 0007): the Chapter List then shows only Releases readable here.
   */
  showOfficialLinks: boolean;
}

/** The most Chapters auto-download fetches ahead. */
export const AUTO_DOWNLOAD_MAX = 10;

export const DEFAULT_PREFERENCES: Preferences = {
  showAdultContent: false,
  languages: ["en"],
  imageLayout: "single",
  pageFit: "height",
  spreadInLandscape: true,
  readingDirections: {},
  carryOnToNextChapter: true,
  textReader: DEFAULT_TEXT_READER_SETTINGS,
  swiftReading: DEFAULT_SWIFT_READING_SETTINGS,
  autoDownloadNext: 0,
  showOfficialLinks: false,
};

// ---- Image reader ----

export const IMAGE_LAYOUTS = ["single", "spread", "scroll"] as const;
/** Single page, two-page spread, or vertical scroll. */
export type ImageLayout = (typeof IMAGE_LAYOUTS)[number];

export const PAGE_FITS = ["width", "height"] as const;
export type PageFit = (typeof PAGE_FITS)[number];

export const READING_DIRECTIONS = ["rtl", "ltr"] as const;
/** The order pages turn in: right-to-left or left-to-right. */
export type ReadingDirection = (typeof READING_DIRECTIONS)[number];

/** The page order a Title reads in: my choice for it, else right-to-left for Manga and left-to-right otherwise. */
export function readingDirectionFor(
  title: { id: string; mediaType: MediaType },
  chosen: Preferences["readingDirections"],
): ReadingDirection {
  return chosen[title.id] ?? (title.mediaType === "Manga" ? "rtl" : "ltr");
}

export const READING_STATUSES = ["Reading", "Plan to Read", "Completed", "On Hold", "Dropped"] as const;
/** Your state for a Title in your Library. */
export type ReadingStatus = (typeof READING_STATUSES)[number];

/** A Library Item: a Title saved in the Library. */
export interface LibraryItem {
  titleId: Title["id"];
  status: ReadingStatus;
  /** ISO 8601 date-time it was added. */
  addedAt: string;
  /** What the Title looked like when added, so the Library shows without asking every Source. */
  title: LibraryTitle;
  /** Where I am in the Title, when I have started it. */
  position: ReadingPosition | null;
}

/** The parts of a Title the Library shows. */
export type LibraryTitle = Pick<TitleDetails, "title" | "mediaType" | "authors" | "coverUrl">;

/** Where you are in a Chapter: the page in an Image Chapter, a spot in the text of a Text Chapter. */
export type ReadingLocation =
  | { kind: "page"; index: number; pageCount: number }
  | {
      kind: "text";
      /** A reflow-proof spot in the text: see `formatTextLocator`. */
      locator: string;
      /** True when the reader has reached the end of the Chapter. */
      atEnd?: boolean;
      /** How far through the Chapter's text the spot is, from 0 to 1, when the reader knows. */
      progress?: number;
    };

/** Where you are in a Title: the Chapter, the Release you read it in, and the spot in it. Synced; the newest update wins. */
export interface ReadingPosition {
  chapter: Chapter;
  /** The Release's Source; a Release id is unique only within its Source. */
  sourceId: Source["id"];
  releaseId: Release["id"];
  /** Page index (0-based, with the Chapter's page count) in an Image Chapter, or a reflow-proof text location. */
  location: ReadingLocation;
  /** ISO 8601 date-time of the reading that set it, as the reading device saw it. */
  updatedAt: string;
}
export {
  buildChapterList,
  chapterKey,
  chaptersByLanguage,
  nextChapter,
  readableIn,
  rowOf,
  type ChapterListOptions,
  type LanguageChapters,
} from "./chapter-list";
export { inLanguages, languageCode } from "./language";
export { pageToResume } from "./resume";
export { formatTextLocator, parseTextLocator, type TextLocator } from "./text-locator";
