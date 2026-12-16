// What the Chapter List says when nothing is readable in my languages: which
// languages are readable here, each added to my languages in one click, and the
// Official Platforms my languages are read on, even while official links are
// hidden (ADR 0008). Filtered by a Scanlation Group that has nothing in my
// languages, it says that instead.
import { inLanguages, type LanguageChapters } from "@global-reader/domain";
import { AddLanguageButton, nothingReadableText } from "./chapter-display";
import { languageName } from "./language-filter";

/**
 * Shown when the Chapter List has no Chapter readable in my languages. Says plainly
 * that nothing is (as "No Chapters in these languages.") when no other language
 * has a Chapter here and my languages have no Official Platform either.
 */
export function NothingReadable({
  languages,
  byLanguage,
  group,
  onAddLanguage,
}: {
  /** My languages. */
  languages: string[];
  /** The Chapter List answer's Chapters by language, whatever the list is filtered by. */
  byLanguage: LanguageChapters[];
  /** The name of the Scanlation Group the list is filtered by, if any. */
  group?: string;
  onAddLanguage: (language: string) => void;
}) {
  const mine = byLanguage.filter((l) => inLanguages(languages, l.language));
  const names = languages.map(languageName).join(" or ");
  // My languages do have Chapters: only the Scanlation Group chosen has none of them.
  if (group !== undefined && mine.some((l) => l.chapters > 0)) {
    return <p className="status">{names ? `${group} has no Chapters in ${names}.` : `${group} has no Chapters.`}</p>;
  }

  const elsewhere = byLanguage.filter((l) => l.chapters > 0 && !inLanguages(languages, l.language));
  const official = mine.filter((l) => l.officialPlatforms.length > 0);
  if (elsewhere.length === 0 && official.length === 0) return <p className="status">No Chapters in these languages.</p>;

  return (
    <section className="nothing-readable" aria-label="Nothing readable in my languages">
      <p className="status">{nothingReadableText(languages)}.</p>
      {elsewhere.length > 0 && (
        <div className="readable-in">
          <span id="readable-in">Readable in:</span>
          <ul aria-labelledby="readable-in">
            {elsewhere.map((l) => (
              <li key={l.language}>
                <AddLanguageButton language={l.language} onAddLanguage={onAddLanguage}>
                  {languageName(l.language)} ({l.chapters})
                </AddLanguageButton>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* Names the platforms only: no link and no link arrow (ADR 0007, 0008). */}
      {official.map((l) => (
        <p key={l.language} className="official-note">
          Official in {languageName(l.language)} on {l.officialPlatforms.join(" / ")}
        </p>
      ))}
    </section>
  );
}
