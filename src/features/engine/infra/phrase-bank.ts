import type { Chapter, EntityId } from "@/shared/types/database";

import {
  buildPhraseBank,
  emptyPhraseBank,
  updatePhraseBank,
  type PhraseBank,
} from "../domain/echo";
import { chapterTextOf, languageOverrideOf } from "../application/build-context";
import type { ChapterText, Language } from "../domain/types";

/**
 * Banco de n-gramas do manuscript inteiro. Reconstruído só ao trocar de
 * projeto; no autosave apenas o capítulo ativo é reinserido.
 */
export function createPhraseBank(
  chapters: Chapter[],
  settings: Record<string, unknown> = {},
  fallbackLanguage: Language = "pt-BR",
): PhraseBank {
  const docs = chapters.map((chapter) =>
    chapterTextOf(
      chapter,
      (languageOverrideOf(settings as never, chapter.id) as Language | undefined) ??
        fallbackLanguage,
    ),
  );
  return buildPhraseBank(docs);
}

export function bankFromChapterTexts(
  chapters: ChapterText[],
  fallbackLanguage: Language = "pt-BR",
): PhraseBank {
  return buildPhraseBank(
    chapters.map((chapter) => ({
      ...chapter,
      language: chapter.language ?? fallbackLanguage,
    })),
  );
}

export function upsertPhraseBank(
  bank: PhraseBank,
  chapter: Chapter,
  language: Language,
): void {
  updatePhraseBank(bank, chapterTextOf(chapter, language));
}

export function upsertChapterText(
  bank: PhraseBank,
  chapter: ChapterText,
): void {
  updatePhraseBank(bank, chapter);
}

export function phraseBankSize(bank: PhraseBank): number {
  let total = 0;
  for (const entries of bank.prefixes.values()) total += entries.length;
  return total;
}

export function chapterIdsInBank(bank: PhraseBank): EntityId[] {
  return [...bank.chapters.keys()];
}

export { emptyPhraseBank };
