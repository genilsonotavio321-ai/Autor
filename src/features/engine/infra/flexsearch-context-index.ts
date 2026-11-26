import { Document } from "flexsearch";

import { foldForSearch } from "@/shared/lib/text";

import type { ContextSnapshot } from "../domain/types";

export interface ContextIndex {
  index: Document;
  docs: Map<string, string>;
}

export interface ContextHit {
  id: string;
  label: string;
  field: "title" | "content";
}

const RESULT_LIMIT = 20;

/**
 * In-memory index over the manuscript and the planning sheets. A malformed
 * snapshot produces an empty index: the engine never writes bad text back.
 */
export function buildContextIndex(snapshot: ContextSnapshot | null): ContextIndex {
  const empty: ContextIndex = { index: new Document({}), docs: new Map() };
  if (!snapshot) return empty;

  try {
    const index = new Document({
      tokenize: "full",
      document: { id: "id", index: ["title", "content"] },
    });
    const docs = new Map<string, string>();
    const add = (id: string, title: string, content: string): void => {
      if (!id || (!title && !content)) return;
      docs.set(id, title);
      index.add({
        id,
        title: foldForSearch(title),
        content: foldForSearch(content),
      });
    };

    for (const chapter of snapshot.manuscript) {
      add(`chapter:${chapter.chapterId}`, chapter.title, chapter.text);
    }
    for (const character of snapshot.characters) {
      add(`character:${character.id}`, character.name,
        [character.description, character.backstory, ...character.traits].filter(Boolean).join(" "));
    }
    for (const location of snapshot.locations) {
      add(`location:${location.id}`, location.name, location.description ?? "");
    }
    for (const entry of snapshot.loreEntries) {
      add(`lore:${entry.id}`, entry.title, JSON.stringify(entry.content));
    }
    for (const beat of snapshot.plotBeats) {
      add(`beat:${beat.id}`, beat.title, beat.description ?? "");
    }
    for (const event of snapshot.timelineEvents) {
      add(`event:${event.id}`, event.title, event.description ?? "");
    }
    return { index, docs };
  } catch {
    return empty;
  }
}

function idsFrom(results: unknown, field: string): string[] {
  if (!Array.isArray(results)) return [];
  const entry = results.find(
    (item) =>
      item !== null &&
      typeof item === "object" &&
      (item as { field?: unknown }).field === field,
  ) as { result?: unknown } | undefined;
  if (!Array.isArray(entry?.result)) return [];
  return entry.result.map((id) => String(id));
}

/** Autosave increments one chapter document instead of rebuilding the index. */
export function upsertContextDocument(
  wrapped: ContextIndex,
  id: string,
  title: string,
  content: string,
): void {
  if (!id) return;
  wrapped.docs.set(id, title);
  try {
    wrapped.index.add({
      id,
      title: foldForSearch(title),
      content: foldForSearch(content),
    });
  } catch {
    // A corrupted document must leave the existing index untouched.
  }
}

export function queryContext(
  wrapped: ContextIndex | null,
  query: string,
  limit = RESULT_LIMIT,
): ContextHit[] {
  const trimmed = query.trim();
  if (!wrapped || !trimmed) return [];
  try {
    const results = wrapped.index.search(foldForSearch(trimmed));
    const seen = new Set<string>();
    const hits: ContextHit[] = [];
    for (const [field, name] of [["title", "title"], ["content", "content"]] as const) {
      for (const id of idsFrom(results, field)) {
        if (seen.has(id)) continue;
        const label = wrapped.docs.get(id);
        if (!label) continue;
        seen.add(id);
        hits.push({ id, label, field: name });
        if (hits.length >= limit) return hits;
      }
    }
    return hits;
  } catch {
    return [];
  }
}
