import { foldForSearch } from "@/shared/lib/text";

import type { ChapterText, Suggestion } from "./types";

export interface PhraseContinuation {
  text: string;
  count: number;
  chapterIds: string[];
}

export interface PhraseBank {
  prefixes: Map<string, PhraseContinuation[]>;
  chapters: Map<string, string>;
}

const PREFIX_SIZE = 3;
const MAX_NGRAM = 6;
/** The active chapter is down-weighted so the ghost is not a literal copy. */
const CURRENT_CHAPTER_WEIGHT = 0.35;

function tokenize(text: string): string[] {
  return text.match(/[\p{L}\p{N}’'-]+/gu) ?? [];
}

function continuationKey(text: string): string {
  return foldForSearch(text).replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
}

function addNgrams(bank: PhraseBank, chapterId: string, text: string): void {
  const tokens = tokenize(text);
  for (let size = PREFIX_SIZE + 1; size <= MAX_NGRAM; size += 1) {
    for (let index = 0; index + size <= tokens.length; index += 1) {
      const prefix = continuationKey(tokens.slice(index, index + PREFIX_SIZE).join(" "));
      const continuation = tokens.slice(index + PREFIX_SIZE, index + size).join(" ");
      if (!prefix || !continuation) continue;
      const key = continuationKey(continuation);
      if (!key) continue;
      const entries = bank.prefixes.get(prefix) ?? [];
      const existing = entries.find((entry) => continuationKey(entry.text) === key);
      if (existing) {
        existing.count += 1;
        if (!existing.chapterIds.includes(chapterId)) existing.chapterIds.push(chapterId);
      } else {
        entries.push({ text: continuation, count: 1, chapterIds: [chapterId] });
      }
      bank.prefixes.set(prefix, entries);
    }
  }
}

export function emptyPhraseBank(): PhraseBank {
  return { prefixes: new Map(), chapters: new Map() };
}

/** Builds the bank from the whole manuscript; malformed text contributes nothing. */
export function buildPhraseBank(chapters: ChapterText[]): PhraseBank {
  const bank = emptyPhraseBank();
  for (const chapter of chapters) {
    if (typeof chapter.text !== "string" || chapter.text.length === 0) continue;
    bank.chapters.set(chapter.chapterId, chapter.text);
    addNgrams(bank, chapter.chapterId, chapter.text);
  }
  return bank;
}

/** Incremental update used on autosave, without rebuilding the whole bank. */
export function updatePhraseBank(bank: PhraseBank, chapter: ChapterText): void {
  if (typeof chapter.text !== "string" || chapter.text.length === 0) return;
  bank.chapters.set(chapter.chapterId, chapter.text);
  addNgrams(bank, chapter.chapterId, chapter.text);
}

export function suggestNext(
  text: string,
  bank: PhraseBank,
  currentChapterId: string,
): Suggestion | null {
  const tokens = tokenize(text);
  if (tokens.length < PREFIX_SIZE) return null;
  const key = continuationKey(tokens.slice(-PREFIX_SIZE).join(" "));
  if (!key) return null;

  let best: { continuation: PhraseContinuation; score: number } | null = null;
  for (const continuation of bank.prefixes.get(key) ?? []) {
    const local = continuation.chapterIds.includes(currentChapterId);
    const score = continuation.count * (local ? CURRENT_CHAPTER_WEIGHT : 1);
    if (score <= 0) continue;
    if (
      best === null ||
      score > best.score ||
      (score === best.score &&
        continuation.text.localeCompare(best.continuation.text) < 0)
    ) {
      best = { continuation, score };
    }
  }
  if (!best) return null;

  return {
    id: `ghost:${key}:${continuationKey(best.continuation.text)}`,
    key,
    text: ` ${best.continuation.text}`,
    start: text.length,
    end: text.length,
    count: best.continuation.count,
    sourceChapterId: best.continuation.chapterIds[0] ?? currentChapterId,
  };
}
