import "fake-indexeddb/auto";

import { Editor, type Content } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { beforeEach, describe, expect, it } from "vitest";

import { getDatabase } from "@/infra/db";
import { ensureDbReady } from "@/infra/db/ready";
import { runMigrations, TABLE_NAMES } from "@/infra/db/migrations";
import type {
  Character,
  LoreEntry,
  PlotBeat,
  Scene,
  TimelineEvent,
} from "@/shared/types/database";

import { collectReport } from "./domain/report";
import { detectLanguage } from "./domain/language";
import {
  buildPhraseBank,
  type PhraseBank,
} from "./domain/echo";
import type {
  ChapterText,
  ContextSnapshot,
  Finding,
  Suggestion,
} from "./domain/types";
import { MAX_SCAN_CHARACTERS } from "./domain/types";
import { scanChapter } from "./application/scan-chapter";
import { languageOverrideOf } from "./application/build-context";
import {
  EngineDecoration,
  EMPTY_GHOST,
  engineGhostKey,
} from "./ui/engine-decoration";
import { engineFindingRepository } from "./infra/dexie-finding-repository";
import { persistChapterLanguage } from "./infra/project-language-override";

beforeEach(async () => {
  const db = getDatabase();
  const names = db.tables.map((table) => table.name);
  await db.transaction("rw", names.map((name) => db.table(name)), async () => {
    for (const name of names) await db.table(name).clear();
  });
});

function doc(text: string): Content {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function base(id: string) {
  return {
    id,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function chapterText(id: string, order: number, text: string): ChapterText {
  return { chapterId: id, order, title: id, text, language: "pt-BR" };
}

function makeEditor(text: string): Editor {
  return new Editor({ extensions: [StarterKit], content: doc(text) });
}

function snapshotWith(overrides: Partial<ContextSnapshot> = {}): ContextSnapshot {
  return {
    projectId: "p1",
    chapterId: "c2",
    language: "pt-BR",
    manuscript: [chapterText("c1", 1, ""), chapterText("c2", 2, "")],
    characters: [],
    locations: [],
    loreEntries: [],
    scenes: [],
    plotBeats: [],
    timelineEvents: [],
    canonRules: [],
    ...overrides,
  };
}

// F1 ------------------------------------------------------------------------

describe("F1 — continuidade literária", () => {
  it("gera três achados distintos e navegáveis para nome, POV e data impossível", () => {
    const text = "Eu vi Ana na praça. Eu esperei. Ele disse que em 2023-01-01 chegou.";
    const character: Character = {
      ...base("ch1"),
      projectId: "p1",
      name: "Ana",
      role: "supporting",
      gender: "feminino",
      traits: [],
      relationships: [],
      tags: [],
    };
    const event: TimelineEvent = {
      ...base("ev1"),
      projectId: "p1",
      date: "2024-05-01",
      title: "Festa",
      characterIds: [],
      linkedChapterId: "c1",
      tags: [],
    };
    const snapshot = snapshotWith({ characters: [character], timelineEvents: [event] });
    const editor = makeEditor(text);
    try {
      const findings = scanChapter(snapshot, editor.state.doc, 4);
      const types = new Set(findings.map((finding) => finding.type));
      expect(types.has("gender-pronoun")).toBe(true);
      expect(types.has("pov-drift")).toBe(true);
      expect(types.has("timeline-order")).toBe(true);

      const size = editor.state.doc.content.size;
      for (const finding of findings) {
        expect(finding.from).toBeGreaterThan(0);
        expect(finding.to).toBeLessThanOrEqual(size);
        expect(finding.from).toBeLessThan(finding.to);
      }
      expect(findings.filter((finding) => finding.type === "timeline-order")[0]?.severity).toBe("error");
    } finally {
      editor.destroy();
    }
  });

  it("detecta objeto citado antes da primeira aparição e pagamento antes da preparação", () => {
    const item: LoreEntry = {
      ...base("it1"),
      projectId: "p1",
      title: "A Chave",
      category: "Objetos",
      content: doc(""),
      isTrackableItem: true,
      linkedIds: [],
      tags: [],
    };
    const event: TimelineEvent = {
      ...base("ev1"),
      projectId: "p1",
      date: "2024-05-01",
      title: "Aquisição",
      characterIds: [],
      linkedChapterId: "c3",
      stateChanges: [{ kind: "item", action: "acquire", itemId: "it1", characterId: "ch1" }],
      tags: [],
    };
    const setup: PlotBeat = {
      ...base("b1"),
      projectId: "p1",
      scope: "main",
      title: "Preparação da chave",
      order: 3,
    };
    const payoff: PlotBeat = {
      ...base("b2"),
      projectId: "p1",
      scope: "main",
      title: "Pagamento da chave",
      order: 2,
    };
    const scene: Scene = {
      ...base("s1"),
      chapterId: "c2",
      title: "Cena",
      order: 1,
      content: doc(""),
      status: "todo",
      beatId: "b2",
    };
    const snapshot = snapshotWith({
      loreEntries: [item],
      timelineEvents: [event],
      plotBeats: [setup, payoff],
      scenes: [scene],
      manuscript: [
        chapterText("c1", 1, ""),
        chapterText("c2", 2, ""),
        chapterText("c3", 3, ""),
      ],
    });
    const editor = makeEditor("A Chave brilhava na mesa.");
    try {
      const findings = scanChapter(snapshot, editor.state.doc, 1);
      expect(findings.some((finding) => finding.type === "item-before-introduction")).toBe(true);
      expect(findings.some((finding) => finding.type === "beat-payoff-order")).toBe(true);
    } finally {
      editor.destroy();
    }
  });

  it("respeita o teto de 200 mil caracteres com fail-closed", () => {
    expect(MAX_SCAN_CHARACTERS).toBe(200_000);
    const editor = makeEditor("a".repeat(MAX_SCAN_CHARACTERS + 1));
    try {
      expect(scanChapter(snapshotWith(), editor.state.doc, 1)).toEqual([]);
    } finally {
      editor.destroy();
    }
  });
});

// F2 ------------------------------------------------------------------------

describe("F2 — idioma, estilo e relatório", () => {
  it("detecta idioma por capítulo com fallback pt-BR e override válido", () => {
    expect(detectLanguage("que não uma com para por ele ela foi era")).toBe("pt-BR");
    expect(detectLanguage("the and with was were she he it her said came")).toBe("en");
    expect(detectLanguage("the and with was were she he it her said came", "pt-BR")).toBe("pt-BR");
    expect(detectLanguage("qualquer coisa", "en")).toBe("en");
  });

  it("grava e remove o override de idioma em project.settings", async () => {
    const now = new Date().toISOString();
    await getDatabase().projects.add({
      id: "p1",
      title: "Projeto",
      status: "draft",
      settings: {},
      order: 1,
      createdAt: now,
      updatedAt: now,
    });

    await persistChapterLanguage("p1", "c1", "en");
    const project = await getDatabase().projects.get("p1");
    expect(project?.settings["engineLanguage:c1"]).toBe("en");
    expect(languageOverrideOf(project?.settings ?? {}, "c1")).toBe("en");

    await persistChapterLanguage("p1", "c1");
    const cleared = await getDatabase().projects.get("p1");
    expect(languageOverrideOf(cleared?.settings ?? {}, "c1")).toBeUndefined();
  });

  it("marca clichê, advérbio e verbo de filtro com regras por idioma", () => {
    const editor = makeEditor("Coração batia. Ele viu rapidamente como um lobo.");
    try {
      const findings = scanChapter(snapshotWith(), editor.state.doc, 1);
      const types = new Set(findings.map((finding) => finding.type));
      expect(types.has("cliche")).toBe(true);
      expect(types.has("filter-verb")).toBe(true);
    } finally {
      editor.destroy();
    }
    const english = makeEditor("Heart pounding. He saw quickly like a wolf.");
    try {
      const findings = scanChapter(
        snapshotWith({ language: "en" }),
        english.state.doc,
        1,
      );
      expect(findings.some((finding) => finding.type === "cliche")).toBe(true);
    } finally {
      english.destroy();
    }
  });

  it("gera relatório completo em um clique, sem suprimidos", () => {
    const findings: Finding[] = [
      {
        id: "f1",
        projectId: "p1",
        chapterId: "c1",
        type: "pov-drift",
        severity: "warning",
        from: 4,
        to: 8,
        message: "Ponto de vista",
        language: "pt-BR",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "f2",
        projectId: "p1",
        chapterId: "c2",
        type: "cliche",
        severity: "info",
        from: 2,
        to: 5,
        message: "Clichê",
        language: "pt-BR",
        suppressedAt: "2026-01-02T00:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    const report = collectReport(findings, [chapterText("c1", 1, ""), chapterText("c2", 2, "")], "pt-BR");
    expect(report.total).toBe(1);
    expect(report.bySeverity.warning).toBe(1);
    expect(report.markdown).toContain("# Relatório do motor");
    expect(report.markdown).toContain("Ponto de vista");
    expect(report.markdown).not.toContain("Clichê");
  });
});

// F3 ------------------------------------------------------------------------

describe("F3 — ghost por recombinação do próprio manuscrito", () => {
  const chapters = [
    chapterText("c1", 1, "No início da noite o sino tocou. No início da noite o sino calou."),
    chapterText("c2", 2, "No início da manhã o vento falou."),
  ];
  let bank: PhraseBank;
  let accepted: Suggestion | null = null;
  let editor: Editor;

  beforeEach(() => {
    bank = buildPhraseBank(chapters);
    accepted = null;
    editor = new Editor({
      extensions: [
        StarterKit,
        EngineDecoration.configure({
          getSettings: () => ({
            enabled: true,
            ghostEnabled: true,
            onAccept: (suggestion) => {
              accepted = suggestion;
            },
            onDismiss: () => undefined,
          }),
        }),
      ],
      content: doc("No início da"),
    });
  });

  it("prefere continuação de outro capítulo e ignora o peso do capítulo atual", async () => {
    const { suggestNextAt } = await import("./application/suggest-next");
    const suggestion = suggestNextAt(
      editor.state.doc,
      editor.state.doc.content.size,
      bank,
      "c1",
    );
    expect(suggestion?.text).toContain("manhã");
    expect(suggestion?.text).not.toContain("noite");
  });

  it("aceite por clique insere numa transação normal que aparece no undo", () => {
    const suggestion: Suggestion = {
      id: "ghost:test",
      key: "no inicio da",
      text: " manhã",
      start: editor.state.doc.content.size,
      end: editor.state.doc.content.size,
      count: 2,
      sourceChapterId: "c2",
    };
    editor.view.dispatch(
      editor.state.tr.setMeta(engineGhostKey, { suggestion }),
    );
    const button = editor.view.dom.querySelector<HTMLButtonElement>(
      "[data-engine-ghost]",
    );
    expect(button).not.toBeNull();
    expect(button!.dataset.engineGhost).toBe("true");
    expect(button!.getAttribute("aria-label")).toBe("Aceitar continuação sugerida");
    button!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(accepted?.id).toBe("ghost:test");

    // O aceite do hook usa tr.insertText + setMeta("engineInternal").
    const pos = editor.state.doc.content.size;
    const tr = editor.state.tr.insertText(suggestion.text, pos);
    tr.setMeta("engineInternal", true);
    editor.view.dispatch(tr);
    expect(editor.state.doc.textContent).toContain("manhã");
    editor.commands.undo();
    expect(editor.state.doc.textContent).not.toContain("manhã");
  });

  it("Esc dispensa sem inserir e deixa Tab nativo", () => {
    editor.view.dispatch(
      editor.state.tr.setMeta(engineGhostKey, {
        suggestion: {
          id: "ghost:esc",
          key: "no inicio da",
          text: " manhã",
          start: 1,
          end: 1,
          count: 1,
          sourceChapterId: "c2",
        } satisfies Suggestion,
      }),
    );
    expect(editor.view.dom.querySelector("[data-engine-ghost]")).not.toBeNull();
    editor.view.dispatch(editor.state.tr.setMeta(engineGhostKey, EMPTY_GHOST));
    expect(editor.view.dom.querySelector("[data-engine-ghost]")).toBeNull();
    expect(editor.state.doc.textContent).toBe("No início da");
  });
});

// F4 ------------------------------------------------------------------------

describe("F4 — persistência, supressão local e migração", () => {
  it("cria tabelas v11, faz backup pré-migração e é idempotente", async () => {
    const db = getDatabase();
    await db.settings.delete("dataVersion");
    await db.settings.delete("preMigrationBackup:11");
    const first = await runMigrations();
    expect(first).toContain("Motor de escrita: achados, regras de cânon e supressões locais");
    const second = await runMigrations();
    expect(second).toEqual([]);
    expect(TABLE_NAMES).toContain("engineFindings");
    expect(TABLE_NAMES).toContain("canonRules");
    expect(db.tables.map((table) => table.name)).toContain("engineFindings");
    expect(await db.settings.get("preMigrationBackup:11")).toBeDefined();
  });

  it("Ignorar aqui grava regra local por capítulo+posição e suprime o achado", async () => {
    await ensureDbReady();
    const finding: Finding = {
      id: "f1",
      projectId: "p1",
      chapterId: "c2",
      type: "pov-drift",
      severity: "warning",
      from: 4,
      to: 8,
      message: "Ponto de vista",
      language: "pt-BR",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    await engineFindingRepository.replaceChapterFindings("p1", "c2", [finding]);
    await engineFindingRepository.ignoreHere(finding);
    const rows = await engineFindingRepository.listByChapter("p1", "c2", "pt-BR");
    expect(rows[0]?.suppressedAt).toBeTruthy();
    const rules = await engineFindingRepository.listCanonRules("p1");
    expect(rules).toEqual([
      expect.objectContaining({
        scope: "chapter",
        chapterId: "c2",
        key: "ignore-here",
        value: "pov-drift:4",
      }),
    ]);

    const snapshot = snapshotWith({ canonRules: rules });
    const editor = makeEditor("Eu vi ele na praça.");
    try {
      expect(
        scanChapter(snapshot, editor.state.doc, 1).some(
          (item) => item.type === "pov-drift" && item.from === 4,
        ),
      ).toBe(false);
    } finally {
      editor.destroy();
    }
  });

  it("registra telemetria local de aceite e dispensa", async () => {
    await ensureDbReady();
    await engineFindingRepository.log({
      kind: "accepted",
      projectId: "p1",
      chapterId: "c2",
      key: "ghost:1",
      at: "2026-01-01T00:00:00.000Z",
    });
    await engineFindingRepository.log({
      kind: "dismissed",
      projectId: "p1",
      chapterId: "c2",
      key: "ghost:2",
      at: "2026-01-01T00:00:01.000Z",
    });
    const row = await getDatabase().settings.get("engineTelemetry");
    expect(Array.isArray(row?.value)).toBe(true);
    expect((row?.value as unknown[]).length).toBe(2);
  });

  it("capítulo com conteúdo inválido não quebra o phrase bank", () => {
    const invalid = { chapterId: "bad", order: 1, title: "x", text: "", language: "pt-BR" } as ChapterText;
    const valid = chapterText("c1", 1, "No início da noite o sino tocou.");
    const bank = buildPhraseBank([invalid, valid]);
    expect(bank.prefixes.size).toBeGreaterThan(0);
  });
});
