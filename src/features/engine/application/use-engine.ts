"use client";

import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { createAutosave } from "@/features/editor/application/autosave";
import { extractDocText } from "@/shared/lib/text";
import { useUiStore } from "@/shared/store/ui-store";
import type { Json } from "@/shared/types/database";

import { collectProjectReport } from "./collect-report";
import { buildContextSnapshot } from "./build-context";
import { scanChapter } from "./scan-chapter";
import { suggestNextAt } from "./suggest-next";
import type { EngineReport } from "../domain/report";
import type {
  ContextSnapshot,
  Finding,
  Language,
  Suggestion,
} from "../domain/types";
import { MAX_SCAN_CHARACTERS } from "../domain/types";
import {
  buildContextIndex,
  upsertContextDocument,
  type ContextIndex,
} from "../infra/flexsearch-context-index";
import { bankFromChapterTexts, upsertChapterText } from "../infra/phrase-bank";
import { engineFindingRepository } from "../infra/dexie-finding-repository";
import { persistChapterLanguage } from "../infra/project-language-override";
import type { PhraseBank } from "../domain/echo";
import {
  engineFindingsKey,
  engineGhostKey,
} from "../ui/engine-decoration";

const SCAN_DEBOUNCE_MS = 800;

interface ScanPayload {
  doc: Editor["state"]["doc"];
  cursor: number;
}

export interface EngineController {
  enabled: boolean;
  ghostEnabled: boolean;
  language: Language;
  languageOverride?: Language;
  setChapterLanguage: (language?: Language) => void;
  findings: Finding[];
  suggestion: Suggestion | null;
  snapshot: ContextSnapshot | null;
  report: EngineReport | null;
  goToFinding: (finding: Finding) => void;
  ignoreHere: (finding: Finding) => Promise<void>;
  acceptGhost: (suggestion: Suggestion) => void;
  dismissGhost: (suggestion: Suggestion) => void;
  refreshReport: () => Promise<void>;
  dismissSuggestion: () => void;
}

/**
 * Hot path: `onUpdate` → 800 ms debounce → scan of the active paragraph only →
 * setMeta for the decorations. The FlexSearch index and phrase bank are built
 * once per project and incremented on autosave. Index corruption yields zero
 * findings: nothing is ever written into the author's text without a click.
 */
export function useEngine({
  editor,
  projectId,
  chapterId,
  chapterTitle,
}: {
  editor: Editor | null;
  projectId: string | null;
  chapterId: string;
  chapterTitle: string;
}): EngineController {
  const enabled = useUiStore((state) => state.engineEnabled);
  const findingsVisible = useUiStore((state) => state.engineFindingsVisible);
  const ghostEnabled = useUiStore((state) => state.ghostEnabled);
  const languageOverride = useUiStore(
    (state) => state.engineLanguageOverrides[chapterId],
  );
  const setEngineLanguageOverride = useUiStore(
    (state) => state.setEngineLanguageOverride,
  );

  const [snapshot, setSnapshot] = useState<ContextSnapshot | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [report, setReport] = useState<EngineReport | null>(null);

  const snapshotRef = useRef<ContextSnapshot | null>(null);
  const bankRef = useRef<PhraseBank | null>(null);
  const indexRef = useRef<ContextIndex | null>(null);
  const editorRef = useRef<Editor | null>(editor);
  const chapterRef = useRef({ chapterId, chapterTitle });
  const flagsRef = useRef({ enabled, ghostEnabled, findingsVisible });
  editorRef.current = editor;
  chapterRef.current = { chapterId, chapterTitle };
  flagsRef.current = { enabled, ghostEnabled, findingsVisible };

  const applyFindings = useCallback((next: Finding[]) => {
    const instance = editorRef.current;
    setFindings(next);
    if (!instance || instance.isDestroyed) return;
    instance.view.dispatch(
      instance.state.tr.setMeta(engineFindingsKey, {
        findings: flagsRef.current.findingsVisible ? next : [],
      } satisfies { findings: Finding[] }),
    );
  }, []);

  const applySuggestion = useCallback((next: Suggestion | null) => {
    const instance = editorRef.current;
    setSuggestion(next);
    if (!instance || instance.isDestroyed) return;
    instance.view.dispatch(
      instance.state.tr.setMeta(engineGhostKey, { suggestion: next }),
    );
  }, []);

  // Project change: rebuild the manuscript snapshot, phrase bank and index.
  useEffect(() => {
    if (!projectId) {
      snapshotRef.current = null;
      bankRef.current = null;
      indexRef.current = null;
      setSnapshot(null);
      applyFindings([]);
      applySuggestion(null);
      return;
    }
    let alive = true;
    void buildContextSnapshot(projectId, chapterRef.current.chapterId)
      .then((next) => {
        if (!alive) return;
        snapshotRef.current = next;
        setSnapshot(next);
        if (!next) {
          bankRef.current = null;
          indexRef.current = null;
          applyFindings([]);
          applySuggestion(null);
          return;
        }
        bankRef.current = bankFromChapterTexts(next.manuscript, next.language);
        indexRef.current = buildContextIndex(next);
      })
      .catch(() => {
        if (!alive) return;
        snapshotRef.current = null;
        bankRef.current = null;
        indexRef.current = null;
        setSnapshot(null);
        applyFindings([]);
        applySuggestion(null);
      });
    return () => {
      alive = false;
    };
  }, [projectId, applyFindings, applySuggestion]);

  // Chapter change inside the same project: keep the bank/index, only retarget.
  useEffect(() => {
    const current = snapshotRef.current;
    if (!current || current.projectId !== projectId) return;
    const language = current.manuscript.find(
      (chapter) => chapter.chapterId === chapterId,
    )?.language;
    const next: ContextSnapshot = {
      ...current,
      chapterId,
      language: language ?? current.language,
    };
    snapshotRef.current = next;
    setSnapshot(next);
    applySuggestion(null);
    void engineFindingRepository
      .listByChapter(projectId, chapterId, next.language)
      .then((rows) => applyFindings(rows.filter((row) => !row.suppressedAt)))
      .catch(() => applyFindings([]));
  }, [chapterId, projectId, applyFindings, applySuggestion]);

  const scan = useCallback(
    (payload: ScanPayload) => {
      const current = snapshotRef.current;
      const instance = editorRef.current;
      if (!current || !instance || instance.isDestroyed) return;
      const text = extractDocText(instance.getJSON() as unknown as Json);
      if (text.length > MAX_SCAN_CHARACTERS) {
        applyFindings([]);
        applySuggestion(null);
        return;
      }

      const nextFindings = scanChapter(current, payload.doc, payload.cursor);
      applyFindings(nextFindings);
      void engineFindingRepository
        .replaceChapterFindings(current.projectId, current.chapterId, nextFindings)
        .catch(() => undefined);

      // Autosave increments the in-memory index and bank instead of rebuilding.
      if (bankRef.current) {
        const active = current.manuscript.find(
          (chapter) => chapter.chapterId === current.chapterId,
        );
        upsertChapterText(bankRef.current, {
          chapterId: current.chapterId,
          order: active?.order ?? 0,
          title: chapterRef.current.chapterTitle,
          text,
          language: current.language,
          content: instance.getJSON() as unknown as Json,
        });
      }
      if (indexRef.current) {
        upsertContextDocument(
          indexRef.current,
          `chapter:${current.chapterId}`,
          chapterRef.current.chapterTitle,
          text,
        );
      }

      const nextSuggestion = flagsRef.current.ghostEnabled
        ? suggestNextAt(payload.doc, payload.cursor, bankRef.current ?? bankFromChapterTexts([], current.language), current.chapterId)
        : null;
      applySuggestion(nextSuggestion);
    },
    [applyFindings, applySuggestion],
  );

  const scanner = useMemo(
    () => createAutosave<ScanPayload>(async (payload) => scan(payload), SCAN_DEBOUNCE_MS),
    [scan],
  );

  // Subscribe directly so transactions marked as engine-internal never loop.
  useEffect(() => {
    if (!editor || !enabled) {
      applyFindings([]);
      applySuggestion(null);
      return;
    }
    const onUpdate = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.getMeta("engineInternal")) return;
      applySuggestion(null);
      scanner.schedule({
        doc: editor.state.doc,
        cursor: editor.state.selection.from,
      });
    };
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
      scanner.cancel();
    };
  }, [editor, enabled, scanner, applyFindings, applySuggestion]);

  useEffect(() => {
    if (!enabled) {
      applyFindings([]);
      applySuggestion(null);
      return;
    }
    const current = snapshotRef.current;
    if (!editor || !current) return;
    scanner.schedule({ doc: editor.state.doc, cursor: editor.state.selection.from });
  }, [enabled, findingsVisible, ghostEnabled, editor, snapshot, scanner, applyFindings, applySuggestion]);

  const setChapterLanguage = useCallback(
    (language?: Language) => {
      const current = snapshotRef.current;
      if (!current) return;
      const projectId = current.projectId;
      setEngineLanguageOverride(chapterId, language);
      void persistChapterLanguage(projectId, chapterId, language)
        .then(() => buildContextSnapshot(projectId, chapterId))
        .then((next) => {
          if (!next) return;
          snapshotRef.current = next;
          setSnapshot(next);
          bankRef.current = bankFromChapterTexts(next.manuscript, next.language);
          indexRef.current = buildContextIndex(next);
          const instance = editorRef.current;
          if (instance && !instance.isDestroyed) {
            scanner.schedule({
              doc: instance.state.doc,
              cursor: instance.state.selection.from,
            });
          }
        })
        .catch(() => undefined);
    },
    [chapterId, scanner, setEngineLanguageOverride],
  );

  const goToFinding = useCallback(
    (finding: Finding) => {
      const instance = editorRef.current;
      if (!instance || instance.isDestroyed) return;
      const max = instance.state.doc.content.size;
      instance
        .chain()
        .focus(Math.min(finding.from, max))
        .setTextSelection({
          from: Math.min(finding.from, max),
          to: Math.min(Math.max(finding.to, finding.from + 1), max),
        })
        .scrollIntoView()
        .run();
    },
    [],
  );

  const ignoreHere = useCallback(
    async (finding: Finding) => {
      try {
        await engineFindingRepository.ignoreHere(finding);
      } catch {
        return;
      }
      const current = snapshotRef.current;
      if (!current) return;
      const updated: ContextSnapshot = {
        ...current,
        canonRules: [
          ...current.canonRules,
          {
            id: `local:${finding.id}`,
            projectId: finding.projectId,
            scope: "chapter",
            key: "ignore-here",
            value: `${finding.type}:${finding.from}`,
            chapterId: finding.chapterId,
            createdAt: new Date().toISOString(),
          },
        ],
      };
      snapshotRef.current = updated;
      setSnapshot(updated);
      applyFindings(findings.filter((item) => item.id !== finding.id));
    },
    [findings, applyFindings],
  );

  const acceptGhost = useCallback(
    (next: Suggestion) => {
      const instance = editorRef.current;
      if (!instance || instance.isDestroyed) return;
      const pos = Math.max(0, Math.min(next.start, instance.state.doc.content.size));
      const tr = instance.state.tr.insertText(next.text, pos);
      tr.setMeta("engineInternal", true);
      instance.view.dispatch(tr);
      instance.view.focus();
      applySuggestion(null);
      const current = snapshotRef.current;
      if (!current) return;
      void engineFindingRepository
        .log({
          kind: "accepted",
          projectId: current.projectId,
          chapterId: current.chapterId,
          key: next.id,
          at: new Date().toISOString(),
        })
        .catch(() => undefined);
      scanner.schedule({ doc: instance.state.doc, cursor: pos + next.text.length });
    },
    [applySuggestion, scanner],
  );

  const dismissGhost = useCallback(
    (next: Suggestion) => {
      applySuggestion(null);
      const current = snapshotRef.current;
      if (!current) return;
      void engineFindingRepository
        .log({
          kind: "dismissed",
          projectId: current.projectId,
          chapterId: current.chapterId,
          key: next.id,
          at: new Date().toISOString(),
        })
        .catch(() => undefined);
    },
    [applySuggestion],
  );

  const refreshReport = useCallback(async () => {
    const current = snapshotRef.current;
    if (!current) return;
    try {
      setReport(
        await collectProjectReport(
          current.projectId,
          current.manuscript,
          current.language,
        ),
      );
    } catch {
      setReport(null);
    }
  }, []);

  return {
    enabled,
    ghostEnabled,
    language: snapshot?.language ?? "pt-BR",
    languageOverride,
    setChapterLanguage,
    findings: enabled && findingsVisible ? findings : [],
    suggestion,
    snapshot,
    report,
    goToFinding,
    ignoreHere,
    acceptGhost,
    dismissGhost,
    refreshReport,
    dismissSuggestion: () => applySuggestion(null),
  };
}
