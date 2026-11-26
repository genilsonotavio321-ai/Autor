import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import type { Finding, Suggestion } from "../domain/types";

export interface EngineFindingState {
  findings: Finding[];
}

export interface EngineGhostState {
  suggestion: Suggestion | null;
}

export const EMPTY_FINDINGS: EngineFindingState = { findings: [] };
export const EMPTY_GHOST: EngineGhostState = { suggestion: null };

export const engineFindingsKey = new PluginKey<EngineFindingState>(
  "engineFindings",
);
export const engineGhostKey = new PluginKey<EngineGhostState>("engineGhost");

export interface EngineDecorationSettings {
  enabled: boolean;
  ghostEnabled: boolean;
  onAccept: (suggestion: Suggestion) => void;
  onDismiss: (suggestion: Suggestion) => void;
}

export interface EngineDecorationOptions {
  getSettings: () => EngineDecorationSettings;
}

const DEFAULT_SETTINGS: EngineDecorationSettings = {
  enabled: false,
  ghostEnabled: false,
  onAccept: () => undefined,
  onDismiss: () => undefined,
};

function findingDecorations(
  doc: ProseMirrorNode,
  state: EngineFindingState,
): Decoration[] {
  const size = doc.content.size;
  const decorations: Decoration[] = [];
  for (const finding of state.findings) {
    if (
      finding.from < 0 ||
      finding.to > size ||
      finding.from >= finding.to
    ) {
      continue;
    }
    decorations.push(
      Decoration.inline(finding.from, finding.to, {
        class: `engine-finding engine-finding-${finding.severity}`,
        "data-finding-id": finding.id,
        "data-finding-type": finding.type,
        title: finding.message,
      }),
    );
  }
  return decorations;
}

function ghostWidget(
  suggestion: Suggestion,
  settings: EngineDecorationSettings,
): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "engine-ghost";
  button.dataset.engineGhost = "true";
  button.dataset.ghostKey = suggestion.id;
  button.setAttribute("aria-label", "Aceitar continuação sugerida");
  button.title = "Toque ou clique para aceitar · Esc para dispensar";
  button.textContent = suggestion.text.trimStart();

  // preventDefault mantém o caret no lugar; o aceite é uma transação normal,
  // então aparece no undo e no histórico de versões. Tab permanece nativo.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    event.preventDefault();
    settings.onAccept(suggestion);
  });
  return button;
}

/**
 * Decorações do motor: sublinhado dos achados e ghost clicável. Nada aqui
 * altera o documento — o aceite é feito pelo hook numa transação normal.
 */
export const EngineDecoration = Extension.create<EngineDecorationOptions>({
  name: "engineDecoration",

  addOptions() {
    return { getSettings: () => DEFAULT_SETTINGS };
  },

  addProseMirrorPlugins() {
    const { getSettings } = this.options;
    return [
      new Plugin<EngineFindingState>({
        key: engineFindingsKey,
        state: {
          init: () => EMPTY_FINDINGS,
          apply: (tr, value) => {
            const meta = tr.getMeta(engineFindingsKey) as
              | EngineFindingState
              | undefined;
            if (meta) return meta;
            if (tr.docChanged) return EMPTY_FINDINGS;
            return value;
          },
        },
        props: {
          decorations: (state) => {
            const settings = getSettings();
            if (!settings.enabled) return DecorationSet.empty;
            const value =
              engineFindingsKey.getState(state) ?? EMPTY_FINDINGS;
            const decorations = findingDecorations(state.doc, value);
            return decorations.length === 0
              ? DecorationSet.empty
              : DecorationSet.create(state.doc, decorations);
          },
        },
      }),
      new Plugin<EngineGhostState>({
        key: engineGhostKey,
        state: {
          init: () => EMPTY_GHOST,
          apply: (tr, value) => {
            const meta = tr.getMeta(engineGhostKey) as
              | EngineGhostState
              | undefined;
            if (meta) return meta;
            if (tr.docChanged) return EMPTY_GHOST;
            return value;
          },
        },
        props: {
          decorations: (state) => {
            const settings = getSettings();
            if (!settings.enabled || !settings.ghostEnabled) {
              return DecorationSet.empty;
            }
            const suggestion =
              engineGhostKey.getState(state)?.suggestion ?? null;
            if (!suggestion) return DecorationSet.empty;
            if (
              suggestion.start < 0 ||
              suggestion.start > state.doc.content.size
            ) {
              return DecorationSet.empty;
            }
            return DecorationSet.create(state.doc, [
              Decoration.widget(
                suggestion.start,
                () => ghostWidget(suggestion, getSettings()),
                { side: 1, key: suggestion.id, marks: [] },
              ),
            ]);
          },
          handleKeyDown: (_view, event) => {
            if (event.key !== "Escape") return false;
            const suggestion =
              engineGhostKey.getState(_view.state)?.suggestion ?? null;
            if (!suggestion) return false;
            getSettings().onDismiss(suggestion);
            return true;
          },
        },
      }),
    ];
  },
});
