import type { Language } from "./types";

const PT_MARKERS = [
  "que", "não", "uma", "com", "para", "por", "ele", "ela", "você", "foi",
  "era", "eram", "são", "está", "disse", "chegou", "onde", "muito", "bem",
  "seu", "sua", "dos", "das", "numa", "num",
];
const EN_MARKERS = [
  "the", "and", "with", "was", "were", "she", "he", "it", "her", "his",
  "you", "your", "this", "that", "there", "said", "came", "where", "very",
  "from", "into", "had", "has", "have", "but", "not", "her", "their",
];
const PT_ACCENTS = /[àáâãéêíóôõúç]/i;
const EN_ONLY_ACCENTS = /[äöüßæœ]/i;

function countMarkers(text: string, markers: string[]): number {
  let total = 0;
  for (const marker of markers) {
    const pattern = new RegExp(`\\b${marker}\\b`, "gi");
    let match = pattern.exec(text);
    while (match !== null) {
      total += 1;
      match = pattern.exec(text);
    }
  }
  return total;
}

/**
 * Per-chapter language detection. A valid override wins; ties fall back to
 * pt-BR so a mostly Portuguese manuscript never flips because of one English
 * proper noun.
 */
export function detectLanguage(text: string, override?: string): Language {
  if (override === "pt-BR" || override === "en") return override;

  const pt = countMarkers(text, PT_MARKERS) + (PT_ACCENTS.test(text) ? 2 : 0);
  const en = countMarkers(text, EN_MARKERS) + (EN_ONLY_ACCENTS.test(text) ? 2 : 0);
  return en > pt ? "en" : "pt-BR";
}

export function languageLabel(language: Language): string {
  return language === "en" ? "English" : "Português (Brasil)";
}
