// What the Chapter List says when nothing is readable in my languages: which
// languages are readable here, each added to my languages in one click, and the
// Official Platforms my languages are read on, even while official links are
// hidden (ADR 0008).
import { inLanguages, type LanguageChapters } from "@global-reader/domain";
import { languageName } from "./language-filter";

/**
 * Shown when the Chapter List has no Chapter readable in my languages. Says plainly
 * that nothing is (as "No Chapters in these languages.") when no other language
 * has a Chapter here and my languages have no Official Platform either.
 */
export function NothingReadable({
  languages,
  byLanguage,
  onAddLanguage,
}: {
  /** My languages. */
  languages: string[];
  /** The Chapter List answer's Chapters by language. */
  byLanguage: LanguageChapters[];
  onAddLanguage: (language: string) => void;
}) {
  const mine = byLanguage.filter((l) => inLanguages(languages, l.language));
  const elsewhere = byLanguage.filter((l) => l.chapters > 0 && !inLanguages(languages, l.language));
  const official = mine.filter((l) => l.officialPlatforms.length > 0);
  if (elsewhere.length === 0 && official.length === 0) return <p className="status">No Chapters in these languages.</p>;

  const names = languages.map(languageName).join(" or ");
  return (
    <section className="nothing-readable" aria-label="Nothing readable in my languages">
      <p className="status">{names ? `No ${names} Chapters readable here.` : "No Chapters readable here."}</p>
      {elsewhere.length > 0 && (
        <div className="readable-in">
          <span id="readable-in">Readable in:</span>
          <ul aria-labelledby="readable-in">
            {elsewhere.map((l) => (
              <li key={l.language}>
                <button
                  type="button"
                  className="quiet"
                  title={`Add ${languageName(l.language)} to my languages`}
                  onClick={() => onAddLanguage(l.language)}
                >
                  {languageName(l.language)} ({l.chapters})
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {official.map((l) => (
        <p key={l.language} className="official-note">
          Official in {languageName(l.language)} on {l.officialPlatforms.join(" / ")} <span aria-hidden="true">↗</span>
        </p>
      ))}
    </section>
  );
}
