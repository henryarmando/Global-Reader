// The image reader: the pages of one Release, laid out as single pages, two-page
// spreads or a vertical scroll, in the Title's page order, fitted to width or
// height and zoomable. Saves my Reading Position as I go and offers the next
// Chapter at the end. Its settings are preferences, so every device shares them.
import {
  DEFAULT_PREFERENCES,
  isExternal,
  readingDirectionFor,
  type ChapterListRow,
  type ImageChapterContent,
  type ImageLayout,
  type MediaType,
  type PageFit,
  type Preferences,
  type ReadingDirection,
  type Release,
  type Source,
  type Title,
  type ReleaseRef,
} from "@global-reader/domain";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { getPreferences, saveReadingPosition, setPreferences, UnauthorizedError } from "./api";
import { navigate, readerHref } from "./router";
import { downloadKey, useDownloads } from "./downloads/downloads";
import { chapterName, Credit, NextChapter } from "./chapter-display";

/** How many pages after the ones shown are fetched ahead. */
const PRELOAD_PAGES = 3;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;
/** Double-tap or double-click zooms to this, or back to fit. */
const DOUBLE_TAP_ZOOM = 2;

/** What the image reader needs about the Chapter it shows. */
export interface ImageChapter {
  /** The Title's Media Type, once its details have answered; it sets the default page order. */
  mediaType?: MediaType;
  pages: ImageChapterContent["pages"];
  /** The Chapter List row this Release is in, when the Chapter List shows it. */
  row?: ChapterListRow;
  release?: Release;
  next?: ChapterListRow;
  /** No next Chapter was found while a Source wasn't answering. */
  nextUnsure?: boolean;
  /** The Chapter List hasn't answered yet. */
  findingNext?: boolean;
  /** Asks again for the next Chapter. */
  findNext?: () => void;
  sources: Map<string, Source>;
  startPage: number;
}

type ReaderSettings = Pick<
  Preferences,
  "imageLayout" | "pageFit" | "spreadInLandscape" | "readingDirections" | "carryOnToNextChapter"
>;

const LAYOUT_NAMES: Record<ImageLayout, string> = {
  single: "Single page",
  spread: "Two-page spread",
  scroll: "Vertical scroll",
};
const FIT_NAMES: Record<PageFit, string> = { width: "Fit width", height: "Fit height" };
const DIRECTION_NAMES: Record<ReadingDirection, string> = { rtl: "Right to left", ltr: "Left to right" };

export function ImageReader({
  titleId,
  release,
  chapter,
  onPageChange,
  onLocked,
}: {
  titleId: Title["id"];
  release: ReleaseRef;
  chapter: ImageChapter;
  /** Told the page I am on (from 0) whenever it changes. */
  onPageChange?: (page: number) => void;
  onLocked: () => void;
}) {
  const [settings, setSettings] = useState<ReaderSettings | null>(null);

  useEffect(() => {
    let live = true;
    getPreferences().then(
      (prefs) => live && setSettings(prefs),
      (e) => {
        if (e instanceof UnauthorizedError) onLocked();
        else if (live) setSettings(DEFAULT_PREFERENCES);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  /** Changes settings here at once and on the server; a per-Title page order merges into the latest saved ones. */
  const change = useCallback(
    async (changes: Partial<ReaderSettings>) => {
      setSettings((s) => s && { ...s, ...changes });
      try {
        if (changes.readingDirections) {
          const latest = await getPreferences();
          changes = { ...changes, readingDirections: { ...latest.readingDirections, ...changes.readingDirections } };
        }
        setSettings(await setPreferences(changes));
      } catch (e) {
        if (e instanceof UnauthorizedError) onLocked();
      }
    },
    [onLocked],
  );

  if (!settings) return <p className="status">Loading…</p>;
  return (
    <Pages
      titleId={titleId}
      release={release}
      chapter={chapter}
      settings={settings}
      change={change}
      onPageChange={onPageChange}
      onLocked={onLocked}
    />
  );
}

/** True while a touch device is held in landscape. */
function useLandscapeTouch(): boolean {
  const query = "(orientation: landscape) and (pointer: coarse)";
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return matches;
}

/**
 * The pages shown together with page `index`: one page, or in a spread the
 * pair it belongs to. The first page stands alone, as a cover does in print.
 */
function shownWith(index: number, layout: ImageLayout, pageCount: number): number[] {
  if (layout !== "spread" || index === 0) return [index];
  const first = index % 2 === 1 ? index : index - 1;
  return first + 1 < pageCount ? [first, first + 1] : [first];
}

function Pages({
  titleId,
  release,
  chapter,
  settings,
  change,
  onPageChange,
  onLocked,
}: {
  titleId: Title["id"];
  release: ReleaseRef;
  chapter: ImageChapter;
  settings: ReaderSettings;
  change: (changes: Partial<ReaderSettings>) => void;
  onPageChange?: (page: number) => void;
  onLocked: () => void;
}) {
  const { pages, row, next } = chapter;
  const last = pages.length - 1;
  const landscape = useLandscapeTouch();
  const layout: ImageLayout =
    settings.imageLayout === "single" && settings.spreadInLandscape && landscape ? "spread" : settings.imageLayout;
  // Until the Title's details answer, a page order I chose for it still holds; otherwise left to right.
  const direction = chapter.mediaType
    ? readingDirectionFor({ id: titleId, mediaType: chapter.mediaType }, settings.readingDirections)
    : (settings.readingDirections[titleId] ?? "ltr");

  const [page, setPage] = useState(chapter.startPage);
  useEffect(() => onPageChange?.(page), [page]);
  const shown = shownWith(page, layout, pages.length);
  /** The last page in view: what my Reading Position records, so reaching the last page ends the Chapter. */
  const furthest = shown[shown.length - 1]!;

  const [zoom, setZoom] = useState(1);
  const zoomTo = useCallback((to: number) => setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, to))), []);

  useEffect(() => {
    saveReadingPosition(titleId, release, { kind: "page", index: furthest, pageCount: pages.length }).catch((e) => {
      if (e instanceof UnauthorizedError) onLocked();
    });
  }, [furthest]);

  // Fetches the next few pages so turning to them doesn't wait. Kept so they aren't dropped mid-load.
  const preloaded = useRef(new Map<string, HTMLImageElement>());
  useEffect(() => {
    if (layout === "scroll") return;
    for (const { url } of pages.slice(furthest + 1, furthest + 1 + PRELOAD_PAGES)) {
      if (preloaded.current.has(url)) continue;
      const image = new Image();
      image.src = url;
      preloaded.current.set(url, image);
    }
  }, [furthest, pages, layout]);

  // Going on past the last page opens the next Chapter, when I want that. With no
  // connection only a downloaded Release of it can open, so it must be one of those.
  // It never carries on to an External Release: leaving for another site takes a click on its link.
  const downloads = useDownloads();
  const carryOnTo =
    settings.carryOnToNextChapter && next
      ? typeof navigator !== "undefined" && navigator.onLine === false
        ? [next.chosen, ...next.alternatives].find((r) => downloads.get(downloadKey(r))?.state === "done")
        : isExternal(next.chosen)
          ? undefined
          : next.chosen
      : undefined;
  const carryOn = useCallback(() => {
    if (carryOnTo) navigate(readerHref(titleId, carryOnTo));
  }, [titleId, carryOnTo]);

  const forward = useCallback(() => {
    if (furthest < last) {
      setPage(furthest + 1);
      setZoom(1);
    } else carryOn();
  }, [furthest, last, carryOn]);
  const back = useCallback(() => {
    if (shown[0]! > 0) {
      setPage(shown[0]! - 1);
      setZoom(1);
    }
  }, [shown[0]]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const paged = layout !== "scroll";
      if (event.key === "+" || event.key === "=") zoomTo(zoom * ZOOM_STEP);
      else if (event.key === "-") zoomTo(zoom / ZOOM_STEP);
      else if (event.key === "0") zoomTo(1);
      else if (paged && (event.key === "PageDown" || event.key === " ")) forward();
      else if (paged && event.key === "PageUp") back();
      else if (paged && event.key === "ArrowRight") (direction === "rtl" ? back : forward)();
      else if (paged && event.key === "ArrowLeft") (direction === "rtl" ? forward : back)();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layout, direction, forward, back, zoom, zoomTo]);

  const viewport = useRef<HTMLDivElement>(null);
  useZoomGestures(viewport, zoom, zoomTo);

  const atEnd = furthest === last;
  const status =
    shown.length === 2 ? `Pages ${shown[0]! + 1}–${shown[1]! + 1} of ${pages.length}` : `Page ${page + 1} of ${pages.length}`;

  return (
    <section className="page-reader" aria-label="Reader">
      <header className="reader-header">
        <h2>{row ? chapterName(row) : "Chapter"}</h2>
        {chapter.release && <Credit release={chapter.release} sources={chapter.sources} />}
      </header>
      <div className="reader-settings" role="group" aria-label="Reader settings">
        <label>
          Layout{" "}
          <select
            value={settings.imageLayout}
            onChange={(e) => change({ imageLayout: e.target.value as ImageLayout })}
          >
            {Object.entries(LAYOUT_NAMES).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Fit{" "}
          <select value={settings.pageFit} onChange={(e) => change({ pageFit: e.target.value as PageFit })}>
            {Object.entries(FIT_NAMES).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Page order{" "}
          <select
            value={direction}
            onChange={(e) => change({ readingDirections: { [titleId]: e.target.value as ReadingDirection } })}
          >
            {Object.entries(DIRECTION_NAMES).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.spreadInLandscape}
            onChange={(e) => change({ spreadInLandscape: e.target.checked })}
          />{" "}
          Two pages in landscape
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.carryOnToNextChapter}
            onChange={(e) => change({ carryOnToNextChapter: e.target.checked })}
          />{" "}
          Carry on into the next Chapter
        </label>
        <span className="zoom-controls">
          <button type="button" onClick={() => zoomTo(zoom / ZOOM_STEP)} disabled={zoom <= MIN_ZOOM}>
            Zoom out
          </button>
          <button type="button" onClick={() => zoomTo(1)} disabled={zoom === 1}>
            Reset zoom
          </button>
          <button type="button" onClick={() => zoomTo(zoom * ZOOM_STEP)} disabled={zoom >= MAX_ZOOM}>
            Zoom in
          </button>
          <span className="status" aria-live="polite">
            Zoom {Math.round(zoom * 100)}%
          </span>
        </span>
      </div>
      <div
        ref={viewport}
        className={`page-viewport layout-${layout} fit-${settings.pageFit}`}
        aria-label="Pages"
        role="region"
        onDoubleClick={(e) => {
          const point = { x: e.clientX, y: e.clientY };
          zoomTo(zoom === 1 ? DOUBLE_TAP_ZOOM : 1);
          keepPointInView(viewport.current, point, zoom === 1 ? DOUBLE_TAP_ZOOM / zoom : 1 / zoom);
        }}
      >
        <div className="page-stage" dir={direction} style={{ "--zoom": zoom } as CSSProperties}>
          {layout === "scroll" ? (
            <ScrollPages pages={pages} startPage={chapter.startPage} onPageInView={setPage} />
          ) : (
            shown.map((index) => <img key={index} src={pages[index]!.url} alt={`Page ${index + 1}`} />)
          )}
        </div>
      </div>
      {layout === "scroll" ? (
        <p className="status reader-position" aria-live="polite">
          {status}
        </p>
      ) : (
        <nav className="reader-controls" aria-label="Page turns" dir={direction}>
          <button type="button" onClick={back} disabled={shown[0] === 0}>
            Previous page
          </button>
          <span className="status" aria-live="polite" dir="ltr">
            {status}
          </span>
          <button type="button" onClick={forward} disabled={atEnd && !carryOnTo}>
            Next page
          </button>
        </nav>
      )}
      {(atEnd || layout === "scroll") && (
        <p className="chapter-end">
          <NextChapter
            titleId={titleId}
            next={next}
            unsure={chapter.nextUnsure}
            finding={chapter.findingNext}
            onRetry={chapter.findNext}
          />
        </p>
      )}
      {layout === "scroll" && carryOnTo && next && (
        <ScrollOn onPast={carryOn} readyWhen={page === last}>
          Keep scrolling for {chapterName(next)}
        </ScrollOn>
      )}
    </section>
  );
}

/**
 * Room below the end of a vertical scroll: scrolling on into it (well into it,
 * and only once I have scrolled with the last page in view) calls `onPast`.
 */
function ScrollOn({ onPast, readyWhen, children }: { onPast: () => void; readyWhen: boolean; children: ReactNode }) {
  const room = useRef<HTMLParagraphElement>(null);
  const ready = useRef(readyWhen);
  ready.current = readyWhen;

  useEffect(() => {
    const element = room.current;
    if (!element) return;
    // Opening a Chapter already scrolled to its end mustn't leave it at once: wait for a scroll of mine.
    let scrolled = false;
    let inView = false;
    const go = () => {
      if (scrolled && inView && ready.current) onPast();
    };
    const onScroll = () => {
      scrolled = true;
      go();
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        inView = !!entry && entry.intersectionRatio >= 0.6;
        go();
      },
      { threshold: [0, 0.6, 1] },
    );
    observer.observe(element);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, [onPast]);

  return (
    <p ref={room} className="scroll-on">
      {children}
    </p>
  );
}

/** Every page, one under another; reports the page most in view as I scroll. */
function ScrollPages({
  pages,
  startPage,
  onPageInView,
}: {
  pages: ImageChapterContent["pages"];
  startPage: number;
  onPageInView: (index: number) => void;
}) {
  const images = useRef<(HTMLImageElement | null)[]>([]);

  useLayoutEffect(() => {
    if (startPage > 0) images.current[startPage]?.scrollIntoView({ block: "start" });
  }, []);

  useEffect(() => {
    const visible = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.index);
          if (entry.isIntersecting) visible.set(index, entry.intersectionRect.height);
          else visible.delete(index);
        }
        let best: number | undefined;
        for (const [index, height] of visible) {
          if (best === undefined || height > visible.get(best)! || (height === visible.get(best) && index < best)) {
            best = index;
          }
        }
        if (best !== undefined) onPageInView(best);
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    for (const image of images.current) if (image) observer.observe(image);
    return () => observer.disconnect();
  }, [pages]);

  return (
    <>
      {pages.map((p, index) => (
        <img
          key={index}
          ref={(el) => {
            images.current[index] = el;
          }}
          data-index={index}
          src={p.url}
          alt={`Page ${index + 1}`}
          loading={Math.abs(index - startPage) <= PRELOAD_PAGES ? "eager" : "lazy"}
        />
      ))}
    </>
  );
}

/** Scrolls a zoomed viewport so the point under the pointer stays put after scaling by `factor`. */
function keepPointInView(viewport: HTMLElement | null, point: { x: number; y: number }, factor: number) {
  if (!viewport) return;
  requestAnimationFrame(() => {
    const box = viewport.getBoundingClientRect();
    const x = point.x - box.left;
    const y = point.y - box.top;
    viewport.scrollLeft = (viewport.scrollLeft + x) * factor - x;
    viewport.scrollTop = (viewport.scrollTop + y) * factor - y;
  });
}

/** Pinch with two fingers, or Ctrl + wheel (and trackpad pinch) with a mouse, to zoom. */
function useZoomGestures(
  viewport: RefObject<HTMLDivElement | null>,
  zoom: number,
  zoomTo: (to: number) => void,
) {
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const touches = new Map<number, { x: number; y: number }>();
    let pinch: { distance: number; zoom: number } | undefined;
    const spread = () => {
      const [a, b] = [...touches.values()];
      return Math.hypot(a!.x - b!.x, a!.y - b!.y);
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch") return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) pinch = { distance: spread(), zoom: zoomNow.current };
    };
    const move = (e: PointerEvent) => {
      if (!touches.has(e.pointerId)) return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && touches.size === 2 && pinch.distance > 0) {
        e.preventDefault();
        zoomTo((pinch.zoom * spread()) / pinch.distance);
      }
    };
    const up = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (touches.size < 2) pinch = undefined;
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomTo(zoomNow.current * Math.exp(-e.deltaY / 200));
    };
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", up);
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", up);
      element.removeEventListener("wheel", wheel);
    };
  }, [zoomTo]);
}
