// "My languages" on the Chapter List: the languages I read as small tags, and
// every other language the Title has in a pick list that opens on demand, so a
// Title translated into thirty languages still takes one tidy line.
import { useEffect, useRef, useState } from "react";

const names = (() => {
  try {
    return new Intl.DisplayNames(undefined, { type: "language" });
  } catch {
    return undefined;
  }
})();

/** Codes Sources use that aren't BCP 47, by the tag that names the same language. */
const BCP47: Record<string, string> = { "es-la": "es-419" };

/** A language's name in words ("Spanish (Latin America)"), else its code. */
export function languageName(code: string): string {
  try {
    const name = names?.of(BCP47[code.toLowerCase()] ?? code);
    return name && name.toLowerCase() !== code.toLowerCase() ? name : code;
  } catch {
    return code;
  }
}

/** Adds one language to my languages: what each "Add {language}" button does. */
export function addingLanguage(languages: string[], onLanguagesChange: (languages: string[]) => void) {
  return (language: string) => onLanguagesChange([...languages, language]);
}

export function LanguageFilter({
  available,
  chosen,
  onChange,
}: {
  /** Every language the Title has Releases in. */
  available: string[];
  /** My languages. */
  chosen: string[];
  onChange: (languages: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const byName = (codes: string[]) =>
    [...new Set(codes)].map((code) => ({ code, name: languageName(code) })).sort((a, b) => a.name.localeCompare(b.name));

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        button.current?.focus();
      } else if (picker.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, [open]);

  const toggle = (code: string, on: boolean) => onChange(on ? [...chosen, code] : chosen.filter((l) => l !== code));

  return (
    <div className="languages" role="group" aria-labelledby="my-languages">
      <span id="my-languages" className="control-label">
        My languages
      </span>
      <ul className="language-tags" aria-label="Languages shown">
        {byName(chosen).map(({ code, name }) => (
          <li key={code} className="language-tag" title={code}>
            <span>{name}</span>
            <button type="button" aria-label={`Remove ${name}`} onClick={() => toggle(code, false)}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <div className="language-picker" ref={picker}>
        <button
          ref={button}
          type="button"
          className="quiet"
          aria-expanded={open}
          aria-controls="language-choices"
          onClick={() => setOpen(!open)}
        >
          Add language
        </button>
        {open && (
          <fieldset id="language-choices" className="language-choices">
            <legend>Languages of this Title</legend>
            {byName([...available, ...chosen]).map(({ code, name }) => (
              <label key={code}>
                <input type="checkbox" checked={chosen.includes(code)} onChange={(e) => toggle(code, e.target.checked)} />
                <span>{name}</span>
                <span className="language-code" aria-hidden="true">
                  {code}
                </span>
              </label>
            ))}
          </fieldset>
        )}
      </div>
    </div>
  );
}
