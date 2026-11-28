/** Geometria da barra de formatação da seleção (editor e teclado virtual). */

export interface ToolbarRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** Faixa deixada livre para o menu nativo de copiar/colar no celular. */
export const NATIVE_SELECTION_MENU_HEIGHT = 56;
export const TOOLBAR_EDGE_MARGIN = 8;
export const TOOLBAR_SELECTION_GAP = 8;

export type SelectionToolbarPosition =
  | { mode: "above-selection"; top: number; left: number }
  | { mode: "above-keyboard"; bottom: number; left: number };

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Altura ocupada pelo teclado virtual, medida pelo `visualViewport`.
 * `offsetTop` entra na conta porque o iOS desloca o viewport ao focar o texto.
 */
export function keyboardInsetOf(input: {
  innerHeight: number;
  viewportHeight: number;
  viewportOffsetTop: number;
}): number {
  return Math.max(
    0,
    input.innerHeight - (input.viewportHeight + input.viewportOffsetTop),
  );
}

/**
 * No desktop a barra fica acima da seleção. No toque ela fica fixa na faixa
 * imediatamente acima do teclado, deixando a faixa de baixo para o menu
 * nativo — as duas barras nunca disputam o mesmo lugar.
 */
export function selectionToolbarPosition(input: {
  selection: ToolbarRect | null;
  toolbarWidth: number;
  toolbarHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  touch: boolean;
  keyboardInset?: number;
  safeAreaBottom?: number;
}): SelectionToolbarPosition | null {
  if (!input.selection) return null;

  const margin = TOOLBAR_EDGE_MARGIN;
  const maxLeft = Math.max(
    margin,
    input.viewportWidth - input.toolbarWidth - margin,
  );
  const center = (input.selection.left + input.selection.right) / 2;
  const left = clamp(center - input.toolbarWidth / 2, margin, maxLeft);

  if (input.touch) {
    const keyboard = Math.max(0, input.keyboardInset ?? 0);
    const safeArea = Math.max(0, input.safeAreaBottom ?? 0);
    return {
      mode: "above-keyboard",
      bottom: clamp(
        keyboard + NATIVE_SELECTION_MENU_HEIGHT + safeArea,
        margin,
        Math.max(margin, input.viewportHeight - input.toolbarHeight - margin),
      ),
      left,
    };
  }

  const above = input.selection.top - input.toolbarHeight - TOOLBAR_SELECTION_GAP;
  if (above >= margin) {
    return { mode: "above-selection", top: above, left };
  }
  return {
    mode: "above-selection",
    top: clamp(
      input.selection.bottom + TOOLBAR_SELECTION_GAP,
      margin,
      Math.max(margin, input.viewportHeight - input.toolbarHeight - margin),
    ),
    left,
  };
}
