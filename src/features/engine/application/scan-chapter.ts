import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import { runsForBlock, indexToPos, runsToText } from "@/features/editor/domain/doc-text";

import { checkContinuity } from "../domain/continuity";
import { checkStyle } from "../domain/style";
import {
  FINDING_TYPE_LABELS,
  MAX_SCAN_CHARACTERS,
  type ContextSnapshot,
  type Finding,
  type FindingDraft,
} from "../domain/types";

/** FNV-1a: id estável para a mesma posição/regra (supressão sobrevive ao rescan). */
function stableId(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function activeBlock(doc: ProseMirrorNode, pos: number): { block: ProseMirrorNode; blockPos: number } | null {
  const bounded = Math.max(0, Math.min(pos, doc.content.size));
  let found: { block: ProseMirrorNode; blockPos: number } | null = null;
  doc.descendants((node, nodePos) => {
    if (found) return false;
    if (!node.isTextblock || node.type.name === "codeBlock") return true;
    if (nodePos <= bounded && bounded <= nodePos + node.nodeSize) {
      found = { block: node, blockPos: nodePos };
      return false;
    }
    return true;
  });
  return found;
}

/** "Ignorar aqui" = regra local por capítulo + posição (decisão 18). */
function ignoredLocally(snapshot: ContextSnapshot, type: string, from: number): boolean {
  return snapshot.canonRules.some(
    (rule) =>
      rule.key === "ignore-here" &&
      rule.chapterId === snapshot.chapterId &&
      rule.value === `${type}:${from}`,
  );
}

/**
 * Varredura determinística do parágrafo ativo. Texto acima do teto produz zero
 * achados — nunca um resultado parcial. As regras rodam em offsets de texto e
 * são mapeadas para posições ProseMirror antes de sair.
 */
export function scanChapter(
  snapshot: ContextSnapshot,
  doc: ProseMirrorNode,
  cursorPos: number,
): Finding[] {
  const target = activeBlock(doc, cursorPos);
  if (!target) return [];
  const runs = runsForBlock(target.block, target.blockPos);
  const text = runsToText(runs);
  if (text.length === 0 || text.length > MAX_SCAN_CHARACTERS) return [];

  const drafts: FindingDraft[] = [
    ...checkContinuity(snapshot, text),
    ...checkStyle(text, snapshot.language),
  ];
  const blockEnd = target.blockPos + target.block.nodeSize;
  const createdAt = new Date().toISOString();
  const findings: Finding[] = [];

  for (const draft of drafts) {
    if (draft.start < 0 || draft.end > text.length || draft.start >= draft.end) continue;
    const from = indexToPos(runs, blockEnd, draft.start);
    const to = indexToPos(runs, blockEnd, draft.end);
    if (ignoredLocally(snapshot, draft.type, from)) continue;
    findings.push({
      id: stableId(`${snapshot.chapterId}|${draft.type}|${from}|${to}|${draft.ruleKey ?? ""}`),
      projectId: snapshot.projectId,
      chapterId: snapshot.chapterId,
      type: draft.type,
      severity: draft.severity,
      from,
      to,
      message:
        snapshot.language === "en"
          ? draft.message
          : `${FINDING_TYPE_LABELS[draft.type]}: ${draft.message}`,
      language: snapshot.language,
      createdAt,
    });
  }

  return findings.sort((a, b) => a.from - b.from || a.type.localeCompare(b.type));
}
