// One way of writing a language. Sources write the same one many ways ("en",
// "en-US", "eng", "English", "en_GB"); every Release language and every language
// I read goes through languageCode, so they compare alike whichever Source a
// Release is from.

/** ISO 639-2 codes and English names Sources use, by their two-letter code. */
const ALIASES: Record<string, string> = {
  eng: "en", english: "en", fre: "fr", fra: "fr", french: "fr", ger: "de", deu: "de", german: "de",
  spa: "es", spanish: "es", ita: "it", italian: "it", por: "pt", portuguese: "pt", dut: "nl", nld: "nl",
  dutch: "nl", lat: "la", latin: "la", rus: "ru", russian: "ru", swe: "sv", swedish: "sv", dan: "da",
  danish: "da", nor: "no", norwegian: "no", fin: "fi", finnish: "fi", pol: "pl", polish: "pl", gre: "el",
  ell: "el", greek: "el", jpn: "ja", japanese: "ja", chi: "zh", zho: "zh", chinese: "zh", kor: "ko",
  korean: "ko", ara: "ar", arabic: "ar", heb: "he", hebrew: "he", hun: "hu", hungarian: "hu", cze: "cs",
  ces: "cs", czech: "cs", tur: "tr", turkish: "tr", ukr: "uk", ukrainian: "uk", vie: "vi", vietnamese: "vi",
  ind: "id", indonesian: "id", tha: "th", thai: "th", cat: "ca", catalan: "ca", esperanto: "eo", epo: "eo",
};

/**
 * A language as one code: lower case, "-" between parts, a two-letter language where
 * there is one ("eng" and "English" are "en"), the region kept ("en-US" is "en-us",
 * as MangaDex writes "pt-br"). "und" for none.
 */
export function languageCode(language: string | undefined): string {
  const parts = (language ?? "").trim().toLowerCase().replace(/_/g, "-").split("-").filter(Boolean);
  if (parts.length === 0) return "und";
  const [primary, ...rest] = parts;
  return [ALIASES[primary!] ?? primary!, ...rest].join("-");
}

/**
 * Whether a Release in `language` is in one of `wanted`. A language without a region
 * takes in every region of it ("en" reads "en-US" and "en-GB"); one with a region keeps to it.
 */
export function inLanguages(wanted: readonly string[], language: string): boolean {
  const code = languageCode(language);
  return wanted.some((w) => {
    const want = languageCode(w);
    return want === code || (!want.includes("-") && code.split("-")[0] === want);
  });
}
