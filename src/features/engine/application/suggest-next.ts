import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import { runsForBlock, runsToText } from "@/features/editor/domain/doc-text";

import { suggestNext, type PhraseBank } from "../domain/echo";
import type { Suggestion } from "../domain/types";

/** Últimas três palavras do parágrafo ativo → continuação do próprio manuscrito. */
export function suggestNextAt(
  doc: ProseMirrorNode,
  cursorPos: number,
  bank: PhraseBank,
  currentChapterId: string,
): Suggestion | null {
  const bounded = Math.max(0, Math.min(cursorPos, doc.content.size));
  const found: { block: ProseMirrorNode | null; pos: number } = {
    block: null,
    pos: 0,
  };
  doc.descendants((node, pos) => {
    if (found.block) return false;
    if (!node.isTextblock || node.type.name === "codeBlock") return true;
    if (pos <= bounded && bounded <= pos + node.nodeSize) {
      found.block = node;
      found.pos = pos;
      return false;
    }
    return true;
  });
  if (!found.block) return null;

  const runs = runsForBlock(found.block, found.pos);
  const text = runsToText(runs);
  const beforeCursor = text.slice(0, Math.max(0, bounded - (found.pos + 1)));
  const suggestion = suggestNext(beforeCursor, bank, currentChapterId);
  if (!suggestion) return null;

  const insertPos = Math.min(bounded, found.pos + found.block.nodeSize - 1);
  return { ...suggestion, start: insertPos, end: insertPos };
}
