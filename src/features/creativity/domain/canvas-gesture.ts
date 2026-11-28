import type { EntityId, IdeaCard } from "@/shared/types/database";

/** Movimento (px) antes do toque virar arraste — tolerância herdada do dnd-kit. */
export const DRAG_SLOP_PX = 6;

/** Tempo parado (ms) até o toque virar hold (seleciona o card). */
export const HOLD_MS = 300;

export type GesturePoint = { x: number; y: number; shiftKey?: boolean };

/** Evento mínimo que o tracker entende — sem DOM, para testar puro. */
export type GestureEvent = GesturePoint & { pointerId: number };

export type GestureHandlers = {
  /** Toque rápido sem movimento: abre o card (ou alterna seleção). */
  onTap?: (point: GesturePoint) => void;
  /** Pressão parada: o dono do gesto decide (menu do card, seleção…). */
  onHold?: (point: GesturePoint) => void;
  onDragStart?: (point: GesturePoint) => void;
  onDragMove?: (point: GesturePoint) => void;
  /** Fim do arraste: persiste o movimento do lote. */
  onDragEnd?: (point: GesturePoint) => void;
  /** pointercancel/blur no meio do arraste: descarta o movimento. */
  onDragCancel?: () => void;
};

export type GestureConfig = GestureHandlers & {
  /** Hold mais curto (alças usam 0: arraste puro, sem tap/hold). */
  holdMs?: number;
  slopPx?: number;
  /**
   * true (cards): após o hold o gesto trava em seleção — mover não arrasta,
   * evita drag acidental com a toolbar aberta. Alças passam false.
   */
  lockAfterHold?: boolean;
  /**
   * true (nodes): pointercancel/blur encerram o arraste com commit no último
   * ponto conhecido. O navegador cancela toques o tempo todo (long-press,
   * borda, região nativa) — descartar apagava o que o dedo já andou.
   */
  commitOnCancel?: boolean;
  /**
   * true (cards): movimento antes do hold cancela o gesto do card e entrega
   * o ponteiro ao canvas. O canvas é sempre priorizado até o hold armar o
   * node; sem isto, arrastar um card antes do hold moveria o card e o plano.
   */
  cancelOnMoveBeforeHold?: boolean;
};

export type GestureTracker = {
  start: (event: GestureEvent) => void;
  move: (event: GestureEvent) => void;
  end: (event: GestureEvent) => void;
  /**
   * Encerra o gesto. `commit: false` descarta o arraste mesmo quando
   * `commitOnCancel` está ligado — o pinch usa isso para não gravar um
   * movimento que o usuário nem terminou.
   */
  cancel: (options?: { commit?: boolean }) => void;
};

type State = "idle" | "pending" | "hold" | "drag";

export function createGestureTracker(config: GestureConfig): GestureTracker {
  const holdMs = config.holdMs ?? HOLD_MS;
  const slopPx = config.slopPx ?? DRAG_SLOP_PX;
  const lockAfterHold = config.lockAfterHold ?? true;
  const commitOnCancel = config.commitOnCancel ?? false;
  const cancelOnMoveBeforeHold = config.cancelOnMoveBeforeHold ?? false;
  let state: State = "idle";
  let pointerId = -1;
  let start: GesturePoint | null = null;
  let last: GesturePoint | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;

  const clearHold = () => {
    if (holdTimer !== null) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  };
  const reset = () => {
    clearHold();
    state = "idle";
    pointerId = -1;
    start = null;
    last = null;
  };
  const distance = (point: GesturePoint) =>
    start ? Math.hypot(point.x - start.x, point.y - start.y) : 0;

  return {
    start(event) {
      // Segundo ponteiro durante um gesto não cria gesto novo.
      if (state !== "idle") return;
      state = "pending";
      pointerId = event.pointerId;
      start = { x: event.x, y: event.y };
      last = start;
      holdTimer = setTimeout(() => {
        if (state !== "pending") return;
        state = "hold";
        config.onHold?.({ x: start!.x, y: start!.y });
      }, holdMs);
    },
    move(event) {
      if (event.pointerId !== pointerId) return;
      last = { x: event.x, y: event.y };
      if (state === "pending") {
        // Movimento além do slop vira drag imediato (sem espera de 250ms).
        if (distance(event) <= slopPx) return;
        clearHold();
        if (cancelOnMoveBeforeHold) {
          // O canvas assume o ponteiro: o card não pode começar a arrastar
          // antes do hold. Sem gesto de card, um tap também não dispara.
          state = "idle";
          pointerId = -1;
          start = null;
          last = null;
          config.onDragCancel?.();
          return;
        }
        state = "drag";
        config.onDragStart?.({ x: event.x, y: event.y });
        return;
      }
      if (state === "drag") {
        config.onDragMove?.({ x: event.x, y: event.y });
        return;
      }
      // Hold travado: mover não arrasta (política do card). Alça segue livre.
      if (state === "hold" && !lockAfterHold && distance(event) > slopPx) {
        state = "drag";
        config.onDragStart?.({ x: event.x, y: event.y });
      }
    },
    end(event) {
      if (event.pointerId !== pointerId) return;
      const point = {
        x: event.x,
        y: event.y,
        ...(event.shiftKey ? { shiftKey: true } : {}),
      };
      if (state === "pending") config.onTap?.(point);
      else if (state === "drag") config.onDragEnd?.(point);
      // Hold: up encerra sem ação — a seleção já foi feita no timer.
      reset();
    },
    cancel(options) {
      if (state === "idle") return;
      if (state === "drag") {
        // Toque cancelado pelo navegador com o arraste já em curso: o dedo
        // andou, então persiste o último ponto conhecido. O pinch passa
        // `commit: false` e descarta o movimento.
        const commit = options?.commit ?? commitOnCancel;
        if (commit && last) config.onDragEnd?.(last);
        else config.onDragCancel?.();
      }
      reset();
    },
  };
}

/**
 * Ids que arrastam junto com o card pego: grupo persistente inteiro;
 * fora dele, a seleção múltipla (se o card pego participa); sozinho, só ele.
 */
export function dragIdsFor(
  card: Pick<IdeaCard, "id" | "groupId">,
  cards: readonly IdeaCard[],
  selection: ReadonlySet<EntityId>,
): EntityId[] {
  if (card.groupId) {
    const ids = cards
      .filter((item) => item.groupId === card.groupId)
      .map((item) => item.id);
    if (ids.length > 0) return ids;
  }
  if (selection.has(card.id)) {
    return cards
      .filter((item) => selection.has(item.id))
      .map((item) => item.id);
  }
  return [card.id];
}

/**
 * Id do card cujo retângulo contém o ponto (coords do conteúdo), ou null.
 * O primeiro retângulo que contém vence; bordas contam como dentro.
 */
export function cardAtPoint(
  rects: Record<
    EntityId,
    { x: number; y: number; width: number; height: number }
  >,
  point: GesturePoint,
): EntityId | null {
  for (const [id, rect] of Object.entries(rects)) {
    if (
      point.x >= rect.x &&
      point.x <= rect.x + rect.width &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.height
    ) {
      return id as EntityId;
    }
  }
  return null;
}
