// Library controls shown wherever a Title is: the Search page, the Title page and the Library.
import { READING_STATUSES, type LibraryItem, type ReadingPosition, type ReadingStatus, type Title } from "@global-reader/domain";
import { useState } from "react";
import { removeFromLibrary, saveToLibrary } from "./api";
import { shortChapterName } from "./chapter-display";

/** Picks a Title's Reading Status. */
export function StatusSelect({ status, onChange }: { status: ReadingStatus; onChange: (status: ReadingStatus) => void }) {
  return (
    <select aria-label="Reading Status" value={status} onChange={(e) => onChange(e.target.value as ReadingStatus)}>
      {READING_STATUSES.map((s) => (
        <option key={s}>{s}</option>
      ))}
    </select>
  );
}

/** "Chapter 3, page 5": where a Reading Position is, for the current layout. */
export function positionLabel(position: ReadingPosition): string {
  const chapter = shortChapterName(position.chapter);
  return position.location.kind === "page" ? `${chapter}, page ${position.location.index + 1}` : chapter;
}

/** Adds a Title to my Library or takes it out. `inLibrary` undefined means still finding out. */
export function LibraryToggle({
  titleId,
  inLibrary,
  onChange,
  onFail,
}: {
  titleId: Title["id"];
  inLibrary: boolean | undefined;
  onChange: (item: LibraryItem | null) => void;
  onFail: (e: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    try {
      if (inLibrary) {
        await removeFromLibrary(titleId);
        onChange(null);
      } else {
        onChange(await saveToLibrary(titleId));
      }
    } catch (e) {
      onFail(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className="quiet" disabled={busy || inLibrary === undefined} onClick={toggle}>
      {inLibrary ? "Remove from Library" : "Add to Library"}
    </button>
  );
}
