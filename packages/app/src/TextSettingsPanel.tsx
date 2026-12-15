// The text reader's settings: how the text flows, its font, size, spacing,
// margins and theme. Changes apply at once; the reader syncs them.
import {
  TEXT_READER_FONTS,
  TEXT_READER_LIMITS,
  type TextReaderMode,
  type TextReaderSettings,
  type TextReaderTheme,
} from "@global-reader/domain";

const MODES: { value: TextReaderMode; label: string }[] = [
  { value: "paged", label: "Paged" },
  { value: "scroll", label: "Scrolling" },
];

const THEMES: { value: TextReaderTheme; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "sepia", label: "Sepia" },
  { value: "dark", label: "Dark" },
];

export function TextSettingsPanel({
  id,
  settings,
  onChange,
}: {
  id: string;
  settings: TextReaderSettings;
  onChange: (settings: TextReaderSettings) => void;
}) {
  const set = <K extends keyof TextReaderSettings>(key: K, value: TextReaderSettings[K]) =>
    onChange({ ...settings, [key]: value });

  const slider = (key: "textSize" | "lineSpacing" | "margins", label: string, shown: string) => {
    const limits = TEXT_READER_LIMITS[key];
    return (
      <label className="setting">
        <span>{label}</span>
        <input
          type="range"
          min={limits.min}
          max={limits.max}
          step={limits.step}
          value={settings[key]}
          onChange={(e) => set(key, Number(e.currentTarget.value))}
        />
        <output>{shown}</output>
      </label>
    );
  };

  return (
    <form id={id} className="text-settings" aria-label="Text settings" onSubmit={(e) => e.preventDefault()}>
      <fieldset>
        <legend>Layout</legend>
        {MODES.map(({ value, label }) => (
          <label key={value}>
            <input type="radio" name="mode" checked={settings.mode === value} onChange={() => set("mode", value)} />{" "}
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Theme</legend>
        {THEMES.map(({ value, label }) => (
          <label key={value}>
            <input type="radio" name="theme" checked={settings.theme === value} onChange={() => set("theme", value)} />{" "}
            {label}
          </label>
        ))}
      </fieldset>
      <label className="setting">
        <span>Font</span>
        <select value={settings.font} onChange={(e) => set("font", e.currentTarget.value as TextReaderSettings["font"])}>
          {TEXT_READER_FONTS.map((font) => (
            <option key={font} value={font}>
              {font}
            </option>
          ))}
        </select>
      </label>
      {slider("textSize", "Text size", `${settings.textSize}px`)}
      {slider("lineSpacing", "Line spacing", settings.lineSpacing.toFixed(1))}
      {slider("margins", "Margins", `${settings.margins}em`)}
    </form>
  );
}
