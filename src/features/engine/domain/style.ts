import type { FindingDraft, Language } from "./types";

const FILTER_VERBS: Record<Language, string[]> = {
  "pt-BR": ["viu", "sentiu", "pareceu", "ouviu", "notou", "percebeu", "pensou"],
  en: ["saw", "felt", "seemed", "heard", "noticed", "realized"],
};

const CLICHES: Record<Language, string[]> = {
  "pt-BR": [
    "era uma vez",
    "no fim tudo",
    "coração batia",
    "luz no fim do túnel",
    "por um fio",
  ],
  en: [
    "it was a dark and stormy night",
    "in the end",
    "heart pounding",
    "better late than never",
    "the calm before the storm",
  ],
};

function matches(pattern: RegExp, text: string): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  const expression = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  let match = expression.exec(text);
  while (match !== null) {
    out.push({ start: match.index, end: match.index + match[0].length });
    if (match[0].length === 0) expression.lastIndex += 1;
    match = expression.exec(text);
  }
  return out;
}

function wordsOf(text: string): string[] {
  return text.match(/[\p{L}\p{N}’'-]+/gu) ?? [];
}

function sentencesOf(text: string): string[] {
  return text.split(/[.!?]+(?:\s+|$)/).map((sentence) => sentence.trim()).filter(Boolean);
}

export function checkStyle(text: string, language: Language): FindingDraft[] {
  if (text.trim().length === 0) return [];
  const drafts: FindingDraft[] = [];
  const words = wordsOf(text);
  const sentences = sentencesOf(text);

  const average = sentences.length > 0 ? words.length / sentences.length : words.length;
  const [minCadence, maxCadence] = language === "en" ? [7, 22] : [8, 25];
  if (average < minCadence || average > maxCadence) {
    drafts.push({
      type: "cadence",
      severity: "info",
      start: 0,
      end: Math.min(text.length, 1),
      message: `Média de ${average.toFixed(1)} palavras por frase (alvo: ${minCadence}–${maxCadence}).`,
    });
  }

  const adverbPattern = language === "en" ? /\b[\p{L}]+ly\b/gu : /\b[\p{L}]+mente\b/giu;
  const adverbs = matches(adverbPattern, text);
  if (words.length > 0 && adverbs.length / words.length > 0.08 && adverbs[0]) {
    drafts.push({
      type: "adverb-density",
      severity: "warning",
      start: adverbs[0].start,
      end: adverbs[0].end,
      message: `${adverbs.length} advérbios em ${words.length} palavras (acima de 8%).`,
    });
  }

  const passivePattern = language === "en"
    ? /\b(?:was|were|is|are|been|being)\s+\p{L}+(?:ed|en)\b/giu
    : /\b(?:foi|foram|era|eram|são|é|ser|sendo)\s+\p{L}+(?:ado|ada|ados|adas)\b/giu;
  const passive = matches(passivePattern, text)[0];
  if (passive) {
    drafts.push({
      type: "passive-voice",
      severity: "info",
      start: passive.start,
      end: passive.end,
      message: "Voz passiva detectada; considere uma construção ativa.",
    });
  }

  const filter = matches(
    new RegExp(`\\b(?:${FILTER_VERBS[language].join("|")})\\b`, "giu"),
    text,
  )[0];
  if (filter) {
    drafts.push({
      type: "filter-verb",
      severity: "info",
      start: filter.start,
      end: filter.end,
      message: "Verbo de filtro: mostre a ação sem passar pela percepção do narrador.",
    });
  }

  const similePattern = language === "en"
    ? /\b(?:like a|like an|as if)\b/giu
    : /\b(?:como um|como uma|tal como)\b/giu;
  const similes = matches(similePattern, text);
  if (similes.length >= 2) {
    const second = similes[1]!;
    drafts.push({
      type: "repeated-simile",
      severity: "warning",
      start: second.start,
      end: second.end,
      message: `Comparação repetida ${similes.length} vezes neste parágrafo.`,
    });
  }

  for (const cliche of CLICHES[language]) {
    const found = matches(new RegExp(`\\b${cliche.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "iu"), text)[0];
    if (!found) continue;
    drafts.push({
      type: "cliche",
      severity: "info",
      start: found.start,
      end: found.end,
      message: `Expressão comum: "${cliche}".`,
    });
  }

  return drafts;
}
