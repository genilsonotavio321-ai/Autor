"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useRouter } from "@/infra/navigation/use-app-router";
import {
  AlignHorizontalJustifyCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalJustifyCenter,
  BookOpen,
  Clapperboard,
  Copy,
  Download,
  FolderOpen,
  Group,
  ImageDown,
  LayoutGrid,
  Map as MapIcon,
  MapPin,
  Maximize,
  Menu,
  Palette,
  Pencil,
  Plus,
  Redo2,
  Save,
  Send,
  Trash2,
  Undo2,
  Ungroup,
  Upload,
  User,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { handleDialogEnter } from "@/shared/lib/keyboard";
import { useUiStore } from "@/shared/store/ui-store";
import type {
  Chapter,
  Character,
  EntityId,
  IdeaBoard,
  IdeaBoardItem,
  IdeaCard,
  IdeaGroup,
  Location,
  Scene,
} from "@/shared/types/database";

import { buildBoardExport, parseBoardExport } from "../domain/board-io";
import {
  cardAtPoint,
  createGestureTracker,
  dragIdsFor,
  type GesturePoint,
  type GestureTracker,
} from "../domain/canvas-gesture";
import {
  alignLeft,
  alignTop,
  distributeHorizontally,
  distributeVertically,
  type LayoutMove,
} from "../domain/canvas-layout";
import { snapToGrid } from "../domain/canvas-camera";
import { exportBoardPng } from "../domain/canvas-export";
import { characterRepository } from "@/features/characters/infra/dexie-character-repository";
import { sceneRepository } from "@/features/plot/infra/dexie-scene-repository";
import { MentionSheet, type MentionSheetTarget } from "@/features/editor/ui/mention-sheet";
import { downloadBlob } from "@/features/export/infra/download";
import { locationRepository } from "@/features/world/infra/dexie-location-repository";
import { ideaBoardRepository } from "../infra/dexie-idea-board-repository";
import { ideaCardRepository } from "../infra/dexie-idea-card-repository";
import { ideaGroupRepository } from "../infra/dexie-idea-group-repository";

import { CanvasBoard } from "./canvas-board";
import { CanvasMinimap } from "./canvas-minimap";
import { CardMenuButton } from "./card-menu-button";
import {
  isCanvasBackground,
  marqueeHits,
  refOpenLabel,
  sameRects,
  snapshotItems,
  type CardRect,
  type Marquee,
} from "./canvas-geometry";
import { removeCard } from "./idea-card-view";
import { SendCardDialog } from "./send-card-dialog";
import { useCanvasCamera } from "./use-canvas-camera";

interface IdeaCanvasProps {
  projectId: EntityId;
  chapters: Chapter[];
}


/** Lista estável para o `??` do useLiveQuery (deps de useMemo/useLayoutEffect). */
const NO_CARDS: IdeaCard[] = [];
const NO_GROUPS: IdeaGroup[] = [];
const NO_BOARDS: IdeaBoard[] = [];
const NO_CHARACTERS: Character[] = [];
const NO_LOCATIONS: Location[] = [];
const NO_SCENES: Scene[] = [];

/** Uma mudança de posição (desfazer/refazer de movimento). */
type MoveOp = {
  id: EntityId;
  from: { x: number; y: number };
  to: { x: number; y: number };
};

/** Ambiente sem hover (celular/tablet): snap automático ao soltar. */
function isTouchEnvironment(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(hover: none)").matches;
}


/** Board de cards com posição livre (x/y persistidos). */
export function IdeaCanvas({ projectId, chapters }: IdeaCanvasProps) {
  const cards =
    useLiveQuery(() => ideaCardRepository.listByProject(projectId), [
      projectId,
    ]) ?? NO_CARDS;
  const groups =
    useLiveQuery(() => ideaGroupRepository.listByProject(projectId), [
      projectId,
    ]) ?? NO_GROUPS;
  const boards =
    useLiveQuery(() => ideaBoardRepository.listByProject(projectId), [
      projectId,
    ]) ?? NO_BOARDS;
  const characters =
    useLiveQuery(() => characterRepository.listByProject(projectId), [
      projectId,
    ]) ?? NO_CHARACTERS;
  const locations =
    useLiveQuery(() => locationRepository.listByProject(projectId), [
      projectId,
    ]) ?? NO_LOCATIONS;
  const scenes =
    useLiveQuery(() => sceneRepository.listByProject(projectId), [
      projectId,
    ]) ?? NO_SCENES;
  const router = useRouter();
  const [editingId, setEditingId] = useState<EntityId | null>(null);
  const [fichaDialogOpen, setFichaDialogOpen] = useState(false);
  /** Seletor aberto de capítulo/cena para virar node do canvas. */
  const [refPicker, setRefPicker] = useState<"chapter" | "scene" | null>(null);
  const [fichaTarget, setFichaTarget] = useState<MentionSheetTarget | null>(
    null,
  );
  const [sendCard, setSendCard] = useState<IdeaCard | null>(null);
  const [dragDelta, setDragDelta] = useState<{
    ids: EntityId[];
    x: number;
    y: number;
  } | null>(null);
  // Posições otimistas: alvo do arraste aplicado na tela enquanto o Dexie
  // não responde. Sem isto o node pisca na posição antiga entre o pointerup
  // e o re-render do liveQuery.
  const [movedCards, setMovedCards] = useState<Record<
    EntityId,
    { x: number; y: number }
  > | null>(null);
  const [rects, setRects] = useState<Record<EntityId, CardRect>>({});
  // shortcut: histórico de posições em memória (perde ao recarregar); snapshot
  // persistido fica para os quadros salvos se incomodar.
  const [undoStack, setUndoStack] = useState<MoveOp[][]>([]);
  const [redoStack, setRedoStack] = useState<MoveOp[][]>([]);
  // Modo seleção: oculto da UI (bugava fácil); setter inacessível.
  const [selectMode] = useState(false);
  const [selection, setSelection] = useState<Set<EntityId>>(new Set());
  // Seleção espelhada: o efeito de touch do board lê sem re-attach.
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const [marquee, setMarquee] = useState<Marquee | null>(null);
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [boardName, setBoardName] = useState("");
  /** Quadro aguardando confirmação de "Carregar" (substitui o canvas). */
  const [confirmBoard, setConfirmBoard] = useState<IdeaBoard | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Configuração: true esconde os botões flutuantes (volta tudo ao menu).
  const canvasButtonsHidden = useUiStore(
    (state) => state.canvasButtonsHidden,
  );
  const canvasSnapToGrid = useUiStore((state) => state.canvasSnapToGrid);
  const setCanvasSnapToGrid = useUiStore(
    (state) => state.setCanvasSnapToGrid,
  );
  /** Minimapa: ligado por padrão em telas largas, alternável com M. */
  const [minimapOpen, setMinimapOpen] = useState(false);
  /** Menu de contexto do card: abre segurando 0,8s sobre o node. */
  const [cardMenu, setCardMenu] = useState<{
    card: IdeaCard;
    x: number;
    y: number;
  } | null>(null);
  /** Quadro ativo: o canvas salva nele até que outro seja criado/carregado. */
  // shortcut: quadro ativo vive em memória; ao recarregar a página, o
  // autosave retoma quando um quadro for criado ou carregado de novo.
  const [activeBoardId, setActiveBoardId] = useState<EntityId | null>(null);

  // Gesto de card ativo (dedo/mouse no meio de um tap/hold/arraste): com
  // 2 dedos, o pan não age — o 1º dedo já começou um gesto no card.
  const gestureActiveRef = useRef(false);
  // Encerra o gesto em andamento (remove os listeners do window).
  const gestureEndRef = useRef<(() => void) | null>(null);
  // Tracker do gesto em andamento: o 2º dedo (pinch) cancela por ele.
  const activeTrackerRef = useRef<GestureTracker | null>(null);
  // Alça de conexão em arraste: origem + ponta em coords de conteúdo.
  const [linkDrag, setLinkDrag] = useState<{
    fromId: EntityId;
    x: number;
    y: number;
  } | null>(null);
  // Resize ao vivo durante o arraste do grip (persiste no pointerup).
  const [resize, setResize] = useState<{
    id: EntityId;
    w: number;
    h: number;
  } | null>(null);
  // Ids que arrastam juntos (grupo persistente ou seleção múltipla).
  const dragIdsRef = useRef<EntityId[]>([]);
  // Ponto do mundo onde o arraste começou: o commit usa delta do mundo, não
  // px de tela divididos pelo zoom da closure (pinch no meio não desalinha).
  const dragStartWorldRef = useRef<{ x: number; y: number } | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  // Rajada de setas: posições originais (undo) e atuais — 1 op por rajada.
  const nudgeRef = useRef<{
    starts: Map<EntityId, { x: number; y: number }>;
    positions: Map<EntityId, { x: number; y: number }>;
  } | null>(null);
  const nudgeTimerRef = useRef<number | undefined>(undefined);
  const groupInputRef = useRef<HTMLInputElement | null>(null);
  const boardInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  // Debounce do seletor de cor do menu (input color dispara a cada arrasto).
  const colorTimerRef = useRef<number | undefined>(undefined);
  // Cascata de criação: quantos nodes já nasceram no foco nesta sessão.
  const spawnIndexRef = useRef(0);

  // Câmera: pan, zoom, pinch e inércia. O transform é escrito direto no DOM,
  // então arrastar o plano não re-renderiza nenhum card.
  const camera = useCanvasCamera(boardRef, contentRef, gridRef, {
    storageKey: `canvas-camera:${projectId}`,
    onPinchStart: () => {
      // Pinch sempre dá zoom: descarta o arraste do card sem gravar e solta
      // o bloqueio de pan para o dedo restante mover o plano.
      activeTrackerRef.current?.cancel({ commit: false });
      gestureEndRef.current?.();
      setCardMenu(null);
    },
  });
  const {
    zoom,
    cameraRef,
    spaceHeldRef,
    pinchActiveRef,
    cardCaptureRef,
    zoomBy,
    setZoom,
    fitTo,
    centerOn,
    clientToWorld,
    subscribe,
    getCamera,
  } = camera;

  const hasCards = cards.length > 0;

  /**
   * Cards na posição que o olho já vê: o alvo otimista do arraste vence o
   * `x/y` do banco até o liveQuery alcançar. Só a renderização usa isto —
   * o banco continua sendo a fonte da verdade.
   */
  const displayCards = useMemo(() => {
    if (!movedCards) return cards;
    let changed = false;
    const next = cards.map((card) => {
      const target = movedCards[card.id];
      if (!target || (card.x === target.x && card.y === target.y)) return card;
      changed = true;
      return { ...card, x: target.x, y: target.y };
    });
    return changed ? next : cards;
  }, [cards, movedCards]);

  // Banco alcançou o alvo (ou o card sumiu): o override sai de cena.
  useEffect(() => {
    if (!movedCards) return;
    const entries = Object.entries(movedCards) as Array<
      [EntityId, { x: number; y: number }]
    >;
    const settled = entries.every(([id, target]) => {
      const card = cards.find((item) => item.id === id);
      return (
        !card ||
        (Math.abs(card.x - target.x) < 0.2 &&
          Math.abs(card.y - target.y) < 0.2)
      );
    });
    if (settled) setMovedCards(null);
  }, [cards, movedCards]);

  /** Nome do grupo de cada card (badge). */
  const groupNames = useMemo(
    () => new Map(groups.map((group) => [group.id, group.name])),
    [groups],
  );

  const selectedCards = useMemo(
    () => cards.filter((card) => selection.has(card.id)),
    [cards, selection],
  );

  // Cards excluídos saem da seleção sozinhos.
  useEffect(() => {
    setSelection((prev) => {
      if (prev.size === 0) return prev;
      const alive = [...prev].filter((id) =>
        cards.some((card) => card.id === id),
      );
      return alive.length === prev.size ? prev : new Set(alive);
    });
  }, [cards]);

  /** Pares únicos de cards conectados (card na lixeira some sozinho). */
  const pairs = useMemo(() => {
    const byId = new Map(cards.map((card) => [card.id, card]));
    const seen = new Set<string>();
    const result: Array<[IdeaCard, IdeaCard]> = [];
    for (const card of cards) {
      for (const linkedId of card.links ?? []) {
        const other = byId.get(linkedId);
        if (!other) continue;
        const key = [card.id, linkedId].sort().join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        result.push([card, other]);
      }
    }
    return result;
  }, [cards]);

  // Âncoras dos nodes em unidades do mundo. O zoom NÃO entra nas deps:
  // mover a câmera não desloca o card no mundo, então remedir tudo a cada
  // passo de zoom era o que travava o pinch. Mede no mount e quando um card
  // muda de tamanho (ResizeObserver por node).
  useLayoutEffect(() => {
    const element = contentRef.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const root = contentRef.current;
      if (!root) return;
      const base = root.getBoundingClientRect();
      const scale = cameraRef.current.zoom;
      const next: Record<EntityId, CardRect> = {};
      for (const node of root.querySelectorAll<HTMLElement>("[data-card-id]")) {
        const rect = node.getBoundingClientRect();
        // getBoundingClientRect devolve px visuais: converte para o mundo.
        next[node.dataset.cardId!] = {
          x: (rect.left - base.left) / scale,
          y: (rect.top - base.top) / scale,
          width: rect.width / scale,
          height: rect.height / scale,
        };
      }
      setRects((prev) => (sameRects(prev, next) ? prev : next));
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(measure);
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return () => {
        if (frame) cancelAnimationFrame(frame);
      };
    }
    const observer = new ResizeObserver(schedule);
    for (const node of element.querySelectorAll("[data-card-id]")) {
      observer.observe(node);
    }
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
    };
    // cameraRef é um ref estável: não entra nas deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards]);

  // Clique no fundo limpa a seleção. Pan do plano e pinch são da câmera —
  // aqui só resta o marquee do modo seleção (desligado na UI hoje).
  useEffect(() => {
    if (!hasCards) return;
    const board = boardRef.current;
    if (!board) return;
    const startMarquee = (event: MouseEvent) => {
      event.preventDefault();
      const start = clientToWorld(event.clientX, event.clientY);
      let current: Marquee = {
        x0: start.x,
        y0: start.y,
        x1: start.x,
        y1: start.y,
      };
      setMarquee(current);
      const onMouseMove = (move: MouseEvent) => {
        const point = clientToWorld(move.clientX, move.clientY);
        current = {
          x0: start.x,
          y0: start.y,
          x1: point.x,
          y1: point.y,
        };
        setMarquee(current);
      };
      const onMouseUp = () => {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
        const hits = marqueeHits(rects, current);
        if (hits.length > 0) {
          setSelection((prev) => new Set([...prev, ...hits]));
        }
        setMarquee(null);
      };
      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    };
    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      const background = isCanvasBackground(event.target);
      if (!background) return;
      if (selectMode) {
        startMarquee(event);
        return;
      }
      if (
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        setSelection(new Set());
      }
    };
    // Toque não gera `mousedown` depois do preventDefault do gesto: limpar a
    // seleção precisa do pointerdown para o fundo responder no celular.
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      if (selectMode) return;
      if (!isCanvasBackground(event.target)) return;
      setSelection(new Set());
    };
    board.addEventListener("mousedown", onMouseDown);
    board.addEventListener("pointerdown", onPointerDown);
    return () => {
      board.removeEventListener("mousedown", onMouseDown);
      board.removeEventListener("pointerdown", onPointerDown);
    };
    // Re-anexa com cards/rects frescos: o marquee precisa dos rects atuais.
  }, [hasCards, rects, selectMode, clientToWorld]);

  // Long-press no iOS/touch abre menu de contexto; gesto ativo não deve.
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (gestureActiveRef.current) event.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  // Menu do card (hold 0,8s) fecha em clique fora ou Esc.
  useEffect(() => {
    if (!cardMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-card-menu]")
      ) {
        return;
      }
      setCardMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCardMenu(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [cardMenu]);

  // Quadro ativo = "arquivo" do canvas: debounce 800ms espelha os cards no
  // quadro até que outro seja criado ou carregado.
  useEffect(() => {
    if (!activeBoardId) return;
    const items = snapshotItems(cards);
    const timer = window.setTimeout(() => {
      void ideaBoardRepository
        .updateItems(activeBoardId, items)
        .catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [activeBoardId, cards]);


  // Esc limpa a seleção (fora de diálogos).
  useEffect(() => {
    if (selection.size === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector("[role='dialog']")) return;
      setSelection(new Set());
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selection]);


  /** Persiste o lote do arraste (1 op de undo) a partir do ponto de soltura. */
  async function commitDrag(point: GesturePoint) {
    const startWorld = dragStartWorldRef.current;
    dragStartWorldRef.current = null;
    const ids = [...dragIdsRef.current];
    if (!startWorld || ids.length === 0) return;
    // Delta no mundo: o ponto de tela passa pela câmera atual dos dois lados.
    const endWorld = clientToWorld(point.x, point.y);
    let dx = endWorld.x - startWorld.x;
    let dy = endWorld.y - startWorld.y;
    if (dx === 0 && dy === 0) return;
    // Snap à grade: desktop só com Shift no drop; celular automático. O
    // deslocamento é aplicado a todos os ids para preservar o grupo.
    if (canvasSnapToGrid && (point.shiftKey || isTouchEnvironment())) {
      const anchor = displayCards.find((item) => item.id === ids[0]);
      if (anchor) {
        const snappedX = snapToGrid(anchor.x + dx);
        const snappedY = snapToGrid(anchor.y + dy);
        dx = snappedX - anchor.x;
        dy = snappedY - anchor.y;
      }
    }
    const ops: MoveOp[] = [];
    const targets: Record<EntityId, { x: number; y: number }> = {};
    for (const id of ids) {
      // Base = posição que está na tela agora (inclui alvo otimista anterior).
      const card = displayCards.find((item) => item.id === id);
      if (!card) continue;
      const to = {
        x: Math.round((card.x + dx) * 10) / 10,
        y: Math.round((card.y + dy) * 10) / 10,
      };
      ops.push({ id, from: { x: card.x, y: card.y }, to });
      targets[id] = to;
    }
    if (ops.length === 0) return;
    // Alvo aplicado antes da escrita: nada de frame na posição antiga.
    setMovedCards((prev) => ({ ...prev, ...targets }));
    try {
      await Promise.all(
        ops.map((op) => ideaCardRepository.move(op.id, op.to.x, op.to.y)),
      );
      setUndoStack((stack) => [...stack, ops]);
      setRedoStack([]);
    } catch {
      // Escrita falhou: some o override para o node voltar ao que o banco tem.
      setMovedCards((prev) => {
        if (!prev) return prev;
        const next = { ...prev };
        for (const id of Object.keys(targets) as EntityId[]) delete next[id];
        return next;
      });
    }
  }


  /** Tap: 1º seleciona (alças visíveis); de novo no único selecionado abre. */
  function handleCardTap(card: IdeaCard, multi: boolean) {
    if (multi) {
      toggleSelect(card.id);
      return;
    }
    if (selection.size === 1 && selection.has(card.id)) {
      // 2º tap (ou duplo) no node selecionado: ficha abre ficha, resto edita.
      if (card.refType) void openFicha(card);
      else setEditingId(card.id);
      return;
    }
    setSelection(new Set([card.id]));
  }

  /** Teclado no card focado: Enter abre/conecta, setas movem, Delete exclui. */
  function handleCardKeyDown(
    event: ReactKeyboardEvent<HTMLDivElement>,
    card: IdeaCard,
  ) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (card.refType) void openFicha(card);
      else setEditingId(card.id);
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      // Foco num card selecionado: a seleção inteira sai (lote).
      if (selection.has(card.id)) void deleteSelection();
      else void removeCard(card);
      return;
    }
    // Setas movem 25px (Shift = 1px); a rajada inteira = 1 undo no flush.
    const step = event.shiftKey ? 1 : 25;
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    nudgeSelection(card, delta[0]!, delta[1]!);
  }

  /** Micro-movimento por seta; 600ms ocioso agrupa a rajada em 1 undo. */
  function nudgeSelection(card: IdeaCard, dx: number, dy: number) {
    const ids = dragIdsFor(card, displayCards, selection);
    if (ids.length === 0) return;
    // Override otimista de um arraste anterior não manda mais: a seta é dona.
    setMovedCards(null);
    if (!nudgeRef.current) {
      const starts = new Map(
        displayCards
          .filter((item) => ids.includes(item.id))
          .map(
            (item) =>
              [item.id, { x: item.x, y: item.y }] as [
                EntityId,
                { x: number; y: number },
              ],
          ),
      );
      nudgeRef.current = { starts, positions: new Map(starts) };
    }
    const burst = nudgeRef.current;
    void Promise.all(
      ids.map((id) => {
        const from = burst.positions.get(id);
        if (!from) return undefined;
        const to = { x: from.x + dx, y: from.y + dy };
        burst.positions.set(id, to);
        return ideaCardRepository.move(id, to.x, to.y);
      }),
    ).catch(() => undefined);
    window.clearTimeout(nudgeTimerRef.current);
    nudgeTimerRef.current = window.setTimeout(() => {
      const current = nudgeRef.current;
      nudgeRef.current = null;
      if (!current) return;
      const ops: MoveOp[] = [];
      for (const [id, from] of current.starts) {
        const to = current.positions.get(id);
        if (!to || (to.x === from.x && to.y === from.y)) continue;
        ops.push({ id, from, to });
      }
      if (ops.length === 0) return;
      setUndoStack((stack) => [...stack, ops]);
      setRedoStack([]);
    }, 600);
  }

  /**
   * Gesto de ponteiro no card. Selecionado: tap abre, arrastar move.
   * Não selecionado: tap seleciona, hold abre o menu, arrastar vira pan
   * (o board assume o dedo). Listeners no window só existem durante o
   * gesto (o 2º dedo não rouba o primeiro).
   */
  function beginCardGesture(
    event: ReactPointerEvent<HTMLDivElement>,
    card: IdeaCard,
  ) {
    if (event.button !== 0) return;
    // Edição inline aberta: nenhum clique vira gesto (nem em outro card).
    if (editingId !== null) return;
    // Espaço pressionado: o ponteiro pertence ao pan, não ao card.
    if (spaceHeldRef.current) return;
    // Botões internos têm handler próprio; não iniciam gesto no card.
    if (
      event.target instanceof Element &&
      event.target.closest("button, a, input, textarea, select")
    ) {
      return;
    }
    if (pinchActiveRef.current) return;
    if (gestureEndRef.current) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const multi = event.ctrlKey || event.metaKey || event.shiftKey;
    const isTouch = event.pointerType !== "mouse";
    const isSelected = selection.has(card.id);
    const tracker = createGestureTracker({
      // Toque: card selecionado arma o movimento com 0,5s; não selecionado
      // abre o menu com 0,8s. Mouse mantém o menu em 0,8s.
      holdMs: isTouch && isSelected ? 500 : 800,
      // Toque selecionado: o hold trava o canvas e libera o arraste do card.
      lockAfterHold: isTouch ? !isSelected : true,
      // Toque: arrastar antes do hold entrega o ponteiro ao canvas (pan).
      cancelOnMoveBeforeHold: isTouch,
      // Toque cancelado pelo navegador não perde o que já andou.
      commitOnCancel: true,
      onTap: () => handleCardTap(card, multi),
      onHold: (point) => {
        // Hold armado: o card é dono do ponteiro; a câmera não dá pan.
        if (isTouch) cardCaptureRef.current = true;
        if (!isSelected) setCardMenu({ card, x: point.x, y: point.y });
      },
      onDragStart: () => {
        // Grab no node: arrastar um card não selecionado seleciona e move
        // (o pan do plano ficou só para o fundo, Espaço e dois dedos).
        if (!selection.has(card.id)) setSelection(new Set([card.id]));
        dragIdsRef.current = dragIdsFor(
          card,
          cards,
          selection.has(card.id) ? selection : new Set([card.id]),
        );
        dragStartWorldRef.current = clientToWorld(startX, startY);
        setDragDelta({ ids: dragIdsRef.current, x: 0, y: 0 });
      },
      onDragMove: (point) => {
        setDragDelta({
          ids: dragIdsRef.current,
          x: point.x - startX,
          y: point.y - startY,
        });
      },
      onDragEnd: (point) => {
        void commitDrag(point);
      },
      onDragCancel: () => {
        dragIdsRef.current = [];
        setDragDelta(null);
      },
    });
    trackGesture(event, tracker);
  }

  /**
   * Anexa o tracker ao window: move/end/cancel fluem enquanto o gesto
   * durar (o 2º dedo não rouba o primeiro) e desmonta sozinho no fim.
   */
  function trackGesture(
    event: ReactPointerEvent<HTMLElement>,
    tracker: GestureTracker,
  ) {
    gestureActiveRef.current = true;
    activeTrackerRef.current = tracker;
    const onMove = (move: PointerEvent) =>
      tracker.move({
        x: move.clientX,
        y: move.clientY,
        pointerId: move.pointerId,
      });
    const onUp = (up: PointerEvent) => {
      tracker.end({
        x: up.clientX,
        y: up.clientY,
        pointerId: up.pointerId,
        shiftKey: up.shiftKey,
      });
      gestureEndRef.current?.();
    };
    const onCancel = () => {
      tracker.cancel();
      gestureEndRef.current?.();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    // Trocar de janela no meio do arraste descarta o movimento.
    window.addEventListener("blur", onCancel);
    gestureEndRef.current = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
      gestureActiveRef.current = false;
      activeTrackerRef.current = null;
      gestureEndRef.current = null;
      // Fim do gesto: o canvas volta a poder dar pan a partir de um card.
      cardCaptureRef.current = false;
      dragIdsRef.current = [];
      setDragDelta(null);
    };
    tracker.start({
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    });
  }

  /** Converte um ponto da tela para coords do mundo (câmera atual). */
  function toContent(point: GesturePoint) {
    return clientToWorld(point.x, point.y);
  }

  /** Alça da borda: arrasta uma linha até outro card para conectar. */
  function beginLinkGesture(
    event: ReactPointerEvent<HTMLElement>,
    card: IdeaCard,
  ) {
    if (event.button !== 0) return;
    if (editingId !== null) return;
    if (pinchActiveRef.current) return;
    if (gestureEndRef.current) return;
    const update = (point: GesturePoint) =>
      setLinkDrag({ fromId: card.id, ...toContent(point) });
    const tracker = createGestureTracker({
      holdMs: 0,
      lockAfterHold: false,
      onDragStart: update,
      onDragMove: update,
      onDragEnd: (point) => void finishLinkDrop(card.id, point),
      onDragCancel: () => setLinkDrag(null),
    });
    trackGesture(event, tracker);
  }

  /** Soltou a linha: conecta se caiu sobre outro card; senão cancela mudo. */
  async function finishLinkDrop(fromId: EntityId, point: GesturePoint) {
    setLinkDrag(null);
    const targetId = cardAtPoint(rects, toContent(point));
    if (!targetId || targetId === fromId) return;
    try {
      await ideaCardRepository.link(fromId, targetId);
    } catch {
      // Cards removidos entre o início e o fim do gesto: sem link, sem ruído.
    }
  }

  /** Grip do canto: redimensiona ao vivo e persiste no soltar. */
  function beginResizeGesture(
    event: ReactPointerEvent<HTMLElement>,
    card: IdeaCard,
  ) {
    if (event.button !== 0) return;
    if (editingId !== null) return;
    if (pinchActiveRef.current) return;
    if (gestureEndRef.current) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const startW = card.w ?? 224;
    const startH = card.h ?? rects[card.id]?.height ?? 120;
    let latest: { w: number; h: number } | null = null;
    const update = (point: GesturePoint) => {
      latest = {
        w: Math.max(200, Math.round(startW + (point.x - startX) / zoom)),
        h: Math.max(120, Math.round(startH + (point.y - startY) / zoom)),
      };
      setResize({ id: card.id, ...latest });
    };
    const tracker = createGestureTracker({
      holdMs: 0,
      lockAfterHold: false,
      onDragStart: update,
      onDragMove: update,
      onDragEnd: () => {
        setResize(null);
        if (latest && (latest.w !== startW || latest.h !== startH)) {
          void ideaCardRepository
            .update(card.id, { w: latest.w, h: latest.h })
            .catch(() => undefined);
        }
      },
      onDragCancel: () => setResize(null),
    });
    trackGesture(event, tracker);
  }

  async function undoMove() {
    const ops = undoStack[undoStack.length - 1];
    if (!ops) return;
    setMovedCards(null);
    try {
      await Promise.all(
        ops.map((op) => ideaCardRepository.move(op.id, op.from.x, op.from.y)),
      );
      setUndoStack((stack) => stack.slice(0, -1));
      setRedoStack((stack) => [...stack, ops]);
    } catch {

    }
  }

  async function redoMove() {
    const ops = redoStack[redoStack.length - 1];
    if (!ops) return;
    setMovedCards(null);
    try {
      await Promise.all(
        ops.map((op) => ideaCardRepository.move(op.id, op.to.x, op.to.y)),
      );
      setRedoStack((stack) => stack.slice(0, -1));
      setUndoStack((stack) => [...stack, ops]);
    } catch {

    }
  }

  /** Alinhar/espaçar é um lote de movimentos: entra no histórico como um. */
  async function applyLayout(moves: LayoutMove[]) {
    if (moves.length === 0) return;
    setMovedCards(null);
    try {
      await Promise.all(
        moves.map((move) =>
          ideaCardRepository.move(move.id, move.to.x, move.to.y),
        ),
      );
      setUndoStack((stack) => [...stack, moves]);
      setRedoStack([]);
    } catch {

    }
  }

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y fora de campos e diálogos.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      const element = event.target as HTMLElement | null;
      if (
        element &&
        (element.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
      ) {
        return;
      }
      if (document.querySelector("[role='dialog']")) return;
      const redo = key === "y" || event.shiftKey;
      event.preventDefault();
      if (redo) void redoMove();
      else void undoMove();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undoStack, redoStack]);

  /**
   * Onde o próximo node nasce: no centro do que o usuário está olhando, em
   * coordenadas do mundo. A cascata anda 24 px de TELA por card — constante
   * em qualquer zoom, diferente do passo fixo no mundo que virava 96 px em 4×.
   */
  function spawnPoint() {
    const board = boardRef.current;
    if (!board) return { x: 16, y: 16 };
    const rect = board.getBoundingClientRect();
    const cam = cameraRef.current;
    const center = clientToWorld(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    // Cascata em px de tela: 24 por card, constante em qualquer zoom.
    const nudge = (24 * (spawnIndexRef.current++ % 5)) / cam.zoom;
    // Canto do node perto do foco (meia largura de w-56). Altura de 100 deixa
    // o topo visível sem jogar o card para cima da tela em zoom alto.
    let x = center.x - 112 + nudge;
    let y = center.y - 100 + nudge;
    // Piso: com zoom alto o canto calculado sai do viewport — 16 px de folga
    // em coordenadas do mundo (divididas pelo zoom) na borda sup-esq.
    const margin = 16 / cam.zoom;
    const minX = cam.x + margin;
    const minY = cam.y + margin;
    if (x < minX) x = minX;
    if (y < minY) y = minY;
    // Teto: idem para a direita/baixo, descontando 80 px do próprio node.
    const maxX = cam.x + rect.width / cam.zoom - 112 - margin;
    const maxY = cam.y + rect.height / cam.zoom - 80 - margin;
    if (x > maxX) x = Math.max(minX, maxX);
    if (y > maxY) y = Math.max(minY, maxY);
    return { x, y };
  }

  async function createCard() {
    // Novo card nasce na mira do usuário, não no canto do mundo.
    const at = spawnPoint();
    try {
      const card = await ideaCardRepository.create({
        projectId,
        x: at.x,
        y: at.y,
      });
      setEditingId(card.id);
    } catch {

    }
  }

  /**
   * Cria um node ligado a uma ficha, capítulo ou cena no canto do canvas.
   * Nada é criado na Estrutura: o node apenas representa o item aqui.
   */
  async function createRefCard(
    refType: NonNullable<IdeaCard["refType"]>,
    entity: { id: string; title: string; content?: string | null },
  ) {
    // Mesma mira e mesma cascata da "Nova ideia"; cor fixa por tipo de node.
    const at = spawnPoint();
    const color =
      refType === "character"
        ? "purple"
        : refType === "location"
          ? "blue"
          : refType === "chapter"
            ? "green"
            : "yellow";
    try {
      await ideaCardRepository.create({
        projectId,
        refType,
        refId: entity.id,
        title: entity.title,
        content: entity.content ?? "",
        color,
        x: at.x,
        y: at.y,
      });

      setFichaDialogOpen(false);
      setRefPicker(null);
    } catch {

    }
  }

  /** Abre o alvo do node: ficha (personagem/local) ou a seção do capítulo/cena. */
  async function openFicha(card: IdeaCard) {
    if (!card.refType || !card.refId) return;
    if (card.refType === "chapter") {
      router.push(`/write/${card.refId}`);
      return;
    }
    if (card.refType === "scene") {
      router.push(`/outline?scene=${card.refId}`);
      return;
    }
    const found =
      card.refType === "character"
        ? await characterRepository.getById(card.refId)
        : await locationRepository.getById(card.refId);
    if (!found) {

      return;
    }
    setFichaTarget({ type: card.refType, id: card.refId });
  }

  async function duplicateCard(card: IdeaCard) {
    try {
      await ideaCardRepository.create({
        projectId,
        title: `${card.title} (cópia)`,
        content: card.content,
        color: card.color,
        refType: card.refType,
        refId: card.refId,
        x: card.x + 24,
        y: card.y + 24,
        w: card.w,
        h: card.h,
        doc: card.doc,
      });

    } catch {

    }
  }

  /** Cor RGB do menu do card: grava com debounce (o picker dispara demais). */
  function commitCardColor(cardId: EntityId, color: string) {
    window.clearTimeout(colorTimerRef.current);
    colorTimerRef.current = window.setTimeout(() => {
      void ideaCardRepository
        .update(cardId, { color })
        .catch(() => undefined);
    }, 250);
  }

  async function removeLink(a: IdeaCard, b: IdeaCard) {
    try {
      await ideaCardRepository.unlink(a.id, b.id);

    } catch {

    }
  }

  function toggleSelect(id: EntityId) {
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function createGroup() {
    const name = groupName.trim();
    if (!name) {

      return;
    }
    if (selectedCards.length < 2) return;
    try {
      const group = await ideaGroupRepository.create({ projectId, name });
      await Promise.all(
        selectedCards.map((card) =>
          ideaCardRepository.update(card.id, { groupId: group.id }),
        ),
      );

      setGroupDialogOpen(false);
      setSelection(new Set());
    } catch {

    }
  }

  async function ungroupSelection() {
    const members = selectedCards.filter((card) => card.groupId);
    if (members.length === 0) return;
    try {
      await Promise.all(
        members.map((card) =>
          ideaCardRepository.update(card.id, { groupId: null }),
        ),
      );
      const groupIds = new Set(members.map((card) => card.groupId));
      for (const groupId of groupIds) {
        // Grupo sem membros visíveis é apagado; card na lixeira com groupId
        // órfão só perde o badge.
        const stillUsed =
          groupId &&
          cards.some(
            (card) =>
              card.groupId === groupId &&
              !members.some((member) => member.id === card.id),
          );
        if (groupId && !stillUsed) {
          await ideaGroupRepository.hardDelete(groupId);
        }
      }

    } catch {

    }
  }

  async function deleteSelection() {
    const members = selectedCards;
    if (members.length === 0) return;
    try {
      await Promise.all(
        members.map((card) => ideaCardRepository.softDelete(card.id)),
      );
      setSelection(new Set());

    } catch {

    }
  }

  async function saveBoard() {
    const name = boardName.trim();
    if (!name) {

      return;
    }
    try {
      const board = await ideaBoardRepository.create({
        projectId,
        name,
        items: snapshotItems(cards),
      });
      // Quadro novo vira o "arquivo" ativo: o canvas passa a salvar nele
      // até que outro quadro seja criado ou carregado.
      setActiveBoardId(board.id);

      setSaveDialogOpen(false);
      setBoardName("");
    } catch {

    }
  }

  /** Exporta o quadro salvo (.json) para levar a outro projeto. */
  function exportBoardFile(board: IdeaBoard) {
    downloadBlob(
      new Blob([JSON.stringify(buildBoardExport(board.items), null, 2)], {
        type: "application/json",
      }),
      `quadro-${board.name}.json`,
    );
  }

  /** Cria cards de um snapshot remapeando `key` → novo id (links incluso). */
  async function createFromItems(items: IdeaBoardItem[]): Promise<number> {
    const idByKey = new Map<string, EntityId>();
    for (const item of items) {
      const card = await ideaCardRepository.create({
        projectId,
        title: item.title,
        content: item.content,
        color: item.color,
        x: item.x,
        y: item.y,
        w: item.w,
        h: item.h,
        refType: item.refType,
        refId: item.refId,
        doc: item.doc,
      });
      idByKey.set(item.key, card.id);
    }
    const withLinks = items.filter((item) => (item.links?.length ?? 0) > 0);
    await Promise.all(
      withLinks.map((item) => {
        const id = idByKey.get(item.key)!;
        const links = (item.links ?? [])
          .map((key) => idByKey.get(key))
          .filter((link): link is EntityId => link !== undefined);
        return links.length > 0
          ? ideaCardRepository.update(id, { links })
          : undefined;
      }),
    );
    return items.length;
  }

  async function importBoardFile(file: File) {
    try {
      await createFromItems(parseBoardExport(JSON.parse(await file.text())));

    } catch {

    }
  }

  async function loadBoard(board: IdeaBoard) {
    // Congela o quadro ativo atual antes da troca: o autosave não pode
    // espelhar o canvas em carga no quadro antigo (nem pela metade).
    setActiveBoardId(null);
    try {
      // Substitui: os cards atuais vão para a lixeira (recuperáveis lá).
      await Promise.all(
        cards.map((card) => ideaCardRepository.softDelete(card.id)),
      );
      await createFromItems(board.items);
      setSelection(new Set());
      // O quadro carregado assume o autosave; a primeira gravação dele é
      // idêntica ao conteúdo carregado (inofensiva).
      setActiveBoardId(board.id);

    } catch {

    }
  }

  async function deleteBoard(board: IdeaBoard) {
    try {
      await ideaBoardRepository.hardDelete(board.id);
      if (activeBoardId === board.id) setActiveBoardId(null);

    } catch {

    }
  }

  /** Exporta o quadro inteiro em PNG (padding 48, escala 2×). */
  async function exportPng() {
    const content = contentRef.current;
    const board = boardRef.current;
    if (!content || !board || cards.length === 0) return;
    // A seleção não vai para a imagem: limpa antes do snapshot.
    setSelection(new Set());
    setCardMenu(null);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    await exportBoardPng(content, Object.values(rects), {
      name: `canvas-${projectId}`,
      background: getComputedStyle(board).backgroundColor,
    });
  }

  // Ações dos atalhos: sempre a versão do render atual (sem listener velho).
  const shortcutActionsRef = useRef<{
    createCard: () => void;
    fit: () => void;
    exportPng: () => void;
  }>({
    createCard: () => undefined,
    fit: () => undefined,
    exportPng: () => undefined,
  });
  shortcutActionsRef.current = {
    createCard: () => void createCard(),
    fit: () => {
      if (cards.length > 0) fitTo(Object.values(rects));
    },
    exportPng: () => void exportPng(),
  };

  // Atalhos do canvas: N, F, G, M, P. Zoom e Espaço ficam na câmera.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const element = event.target as HTMLElement | null;
      if (
        element &&
        (element.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
      ) {
        return;
      }
      // A paleta de comandos mantém um dialog oculto no DOM: bloquear só por
      // existirem mataria os atalhos. Só um dialog visível conta.
      const dialogOpen = Array.from(
        document.querySelectorAll("[role='dialog']"),
      ).some((node) => node.getClientRects().length > 0);
      if (dialogOpen) return;
      const key = event.key.toLowerCase();
      if (key === "n") {
        event.preventDefault();
        shortcutActionsRef.current.createCard();
      } else if (key === "f") {
        event.preventDefault();
        shortcutActionsRef.current.fit();
      } else if (key === "g") {
        event.preventDefault();
        setCanvasSnapToGrid(!canvasSnapToGrid);
      } else if (key === "m") {
        event.preventDefault();
        setMinimapOpen((open) => !open);
      } else if (key === "p") {
        event.preventDefault();
        shortcutActionsRef.current.exportPng();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canvasSnapToGrid, setCanvasSnapToGrid]);

  return (
    <div className="relative flex h-full flex-col">
      <CanvasBoard
        boardRef={boardRef}
        contentRef={contentRef}
        gridRef={gridRef}
        cards={displayCards}
        zoom={zoom}
        pairs={pairs}
        rects={rects}
        linkDrag={linkDrag}
        marquee={marquee}
        selection={selection}
        editingId={editingId}
        dragDelta={dragDelta}
        resize={resize}
        groupNames={groupNames}
        onEditEnd={() => setEditingId(null)}
        onRemoveLink={removeLink}
        onLinkHandleDown={beginLinkGesture}
        onResizeHandleDown={beginResizeGesture}
        onGestureDown={beginCardGesture}
        onCardKeyDown={handleCardKeyDown}
      />

      <input
        ref={uploadInputRef}
        type="file"
        accept="application/json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Reset permite importar o mesmo arquivo duas vezes.
          event.target.value = "";
          if (file) void importBoardFile(file);
        }}
      />
      <div className="absolute top-3 right-3 z-40 flex flex-col gap-2">
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Menu do canvas"
            title="Espaço + arraste (ou dois dedos) move o canvas; Ctrl + rola dá zoom"
            className="flex size-10 items-center justify-center rounded-full border-border/70 bg-card/90 shadow-lg backdrop-blur transition-none"
          >
            <Menu aria-hidden className="size-5" />
          </button>
        </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="max-h-[70vh] overflow-y-auto"
          >
            <DropdownMenuLabel>Canvas</DropdownMenuLabel>
            <DropdownMenuItem onClick={() => void createCard()}>
              <Plus aria-hidden className="size-4" /> Nova ideia
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setFichaDialogOpen(true)}>
              <Users aria-hidden className="size-4" /> Adicionar ficha
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setRefPicker("chapter")}>
              <BookOpen aria-hidden className="size-4" /> Adicionar capítulo
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setRefPicker("scene")}>
              <Clapperboard aria-hidden className="size-4" /> Adicionar cena
            </DropdownMenuItem>
            {canvasButtonsHidden ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => zoomBy(1 / 1.25)}>
                  <ZoomOut aria-hidden className="size-4" /> Afastar
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => zoomBy(1.25)}>
                  <ZoomIn aria-hidden className="size-4" /> Aproximar
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={undoStack.length === 0}
                  onClick={() => void undoMove()}
                >
                  <Undo2 aria-hidden className="size-4" /> Desfazer movimento
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={redoStack.length === 0}
                  onClick={() => void redoMove()}
                >
                  <Redo2 aria-hidden className="size-4" /> Refazer movimento
                </DropdownMenuItem>
              </>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={cards.length === 0}
              onClick={() => fitTo(Object.values(rects))}
            >
              <Maximize aria-hidden className="size-4" /> Enquadrar tudo
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setZoom(1)}>
              <ZoomIn aria-hidden className="size-4" /> Zoom 100%
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={cards.length === 0}
              onClick={() => void exportPng()}
            >
              <ImageDown aria-hidden className="size-4" /> Exportar PNG
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setMinimapOpen((open) => !open)}>
              <MapIcon aria-hidden className="size-4" /> Minimapa
              {minimapOpen ? " (ligado)" : ""}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setCanvasSnapToGrid(!canvasSnapToGrid)}
            >
              <LayoutGrid aria-hidden className="size-4" /> Encaixar na grade
              {canvasSnapToGrid ? " (ligado)" : ""}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={cards.length === 0}
              onClick={() => {
                setBoardName("");
                setSaveDialogOpen(true);
              }}
            >
              <Save aria-hidden className="size-4" /> Criar quadro
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FolderOpen aria-hidden className="size-4" /> Quadros
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem
                  onClick={() => uploadInputRef.current?.click()}
                >
                  <Download aria-hidden className="size-4" /> Importar quadro
                </DropdownMenuItem>
                {boards.length > 0 ? <DropdownMenuSeparator /> : null}
                {boards.map((board) => (
                  <div
                    key={board.id}
                    className="flex items-center gap-1 px-1.5 py-1"
                  >
                    <span className="min-w-0 flex-1 truncate select-none">
                      {board.name}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-6 shrink-0"
                      aria-label={`Carregar quadro ${board.name}`}
                      title="Carregar"
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmBoard(board);
                      }}
                    >
                      <FolderOpen aria-hidden className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-6 shrink-0"
                      aria-label={`Exportar quadro ${board.name}`}
                      title="Exportar"
                      onClick={() => {
                        setMenuOpen(false);
                        exportBoardFile(board);
                      }}
                    >
                      <Upload aria-hidden className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="text-destructive size-6 shrink-0 hover:text-destructive"
                      aria-label={`Excluir quadro ${board.name}`}
                      title="Excluir"
                      onClick={() => {
                        setMenuOpen(false);
                        void deleteBoard(board);
                      }}
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </Button>
                  </div>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {selection.size > 0 ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>
                  {selection.size} selecionado{selection.size === 1 ? "" : "s"}
                </DropdownMenuLabel>
                {selection.size >= 2 ? (
                  <>
                    <DropdownMenuItem
                      onClick={() =>
                        void applyLayout(alignTop(selectedCards))
                      }
                    >
                      <AlignStartVertical aria-hidden className="size-4" />
                      Alinhar pelo topo
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() =>
                        void applyLayout(alignLeft(selectedCards))
                      }
                    >
                      <AlignStartHorizontal aria-hidden className="size-4" />
                      Alinhar pela esquerda
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={selection.size < 3}
                      onClick={() =>
                        void applyLayout(distributeVertically(selectedCards))
                      }
                    >
                      <AlignVerticalJustifyCenter
                        aria-hidden
                        className="size-4"
                      />{" "}
                      Espaçar verticalmente
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={selection.size < 3}
                      onClick={() =>
                        void applyLayout(distributeHorizontally(selectedCards))
                      }
                    >
                      <AlignHorizontalJustifyCenter
                        aria-hidden
                        className="size-4"
                      />{" "}
                      Espaçar horizontalmente
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        setGroupName("");
                        setGroupDialogOpen(true);
                      }}
                    >
                      <Group aria-hidden className="size-4" /> Agrupar
                    </DropdownMenuItem>
                  </>
                ) : null}
                {selectedCards.some((card) => card.groupId) ? (
                  <DropdownMenuItem
                    onClick={() => void ungroupSelection()}
                  >
                    <Ungroup aria-hidden className="size-4" /> Desagrupar
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  className="text-destructive"
                  onClick={() => void deleteSelection()}
                >
                  <Trash2 aria-hidden className="size-4" /> Excluir (
                  {selection.size})
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setSelection(new Set())}>
                  <X aria-hidden className="size-4" /> Limpar seleção
                </DropdownMenuItem>
              </>
            ) : null}
            {selectedCards.length === 1 ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>
                  {selectedCards[0]!.title}
                </DropdownMenuLabel>
                {selectedCards[0]!.refType ? (
                  <DropdownMenuItem
                    onClick={() => void openFicha(selectedCards[0]!)}
                  >
                    <BookOpen aria-hidden className="size-4" />{" "}
                    {refOpenLabel(selectedCards[0]!.refType)}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onClick={() => setEditingId(selectedCards[0]!.id)}
                  >
                    <Pencil aria-hidden className="size-4" /> Editar
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onClick={() => setSendCard(selectedCards[0]!)}
                >
                  <Send aria-hidden className="size-4" /> Transformar “
                  {selectedCards[0]!.title}” em cena
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => void duplicateCard(selectedCards[0]!)}
                >
                  <Copy aria-hidden className="size-4" /> Duplicar
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {!canvasButtonsHidden ? (
          <>
            <button
              type="button"
              aria-label="Desfazer movimento"
              title="Desfazer movimento"
              disabled={undoStack.length === 0}
              onClick={() => void undoMove()}
              className="flex size-10 items-center justify-center rounded-full border-border/70 bg-card/90 shadow-lg backdrop-blur transition-none disabled:opacity-40"
            >
              <Undo2 aria-hidden className="size-5" />
            </button>
            <button
              type="button"
              aria-label="Refazer movimento"
              title="Refazer movimento"
              disabled={redoStack.length === 0}
              onClick={() => void redoMove()}
              className="flex size-10 items-center justify-center rounded-full border-border/70 bg-card/90 shadow-lg backdrop-blur transition-none disabled:opacity-40"
            >
              <Redo2 aria-hidden className="size-5" />
            </button>
            <button
              type="button"
              aria-label="Afastar"
              title="Afastar"
              onClick={() => zoomBy(1 / 1.25)}
              className="flex size-10 items-center justify-center rounded-full border-border/70 bg-card/90 shadow-lg backdrop-blur transition-none"
            >
              <ZoomOut aria-hidden className="size-5" />
            </button>
            <button
              type="button"
              aria-label="Aproximar"
              title="Aproximar"
              onClick={() => zoomBy(1.25)}
              className="flex size-10 items-center justify-center rounded-full border-border/70 bg-card/90 shadow-lg backdrop-blur transition-none"
            >
              <ZoomIn aria-hidden className="size-5" />
            </button>
          </>
        ) : null}
      </div>
      {minimapOpen ? (
        <CanvasMinimap
          boardRef={boardRef}
          rects={rects}
          subscribe={subscribe}
          getCamera={getCamera}
          onNavigate={centerOn}
        />
      ) : null}
      {cardMenu ? (
        <div
          data-card-menu
          role="menu"
          aria-label={`Ações de ${cardMenu.card.title}`}
          className="fixed z-50 grid min-w-44 gap-0.5 rounded-xl border-border/70 bg-popover p-1.5 text-sm shadow-lg"
          style={{
            left: Math.min(cardMenu.x, window.innerWidth - 190),
            top: Math.min(cardMenu.y, window.innerHeight - 240),
          }}
        >
          {cardMenu.card.refType ? (
            <CardMenuButton
              label={refOpenLabel(cardMenu.card.refType)}
              icon={BookOpen}
              onClick={() => {
                const card = cardMenu.card;
                setCardMenu(null);
                void openFicha(card);
              }}
            />
          ) : (
            <CardMenuButton
              label="Editar"
              icon={Pencil}
              onClick={() => {
                const card = cardMenu.card;
                setCardMenu(null);
                setEditingId(card.id);
              }}
            />
          )}
          <CardMenuButton
            label="Transformar em cena"
            icon={Send}
            onClick={() => {
              const card = cardMenu.card;
              setCardMenu(null);
              setSendCard(card);
            }}
          />
          <CardMenuButton
            label="Duplicar"
            icon={Copy}
            onClick={() => {
              const card = cardMenu.card;
              setCardMenu(null);
              void duplicateCard(card);
            }}
          />
          <div className="flex items-center gap-2 px-1.5 py-1 select-none">
            <Palette
              aria-hidden
              className="text-muted-foreground size-4"
            />
            <input
              type="color"
              aria-label="Cor do card"
              className="h-6 w-8 cursor-pointer rounded border bg-transparent"
              defaultValue={
                cardMenu.card.color?.startsWith("#")
                  ? cardMenu.card.color
                  : "#eab308"
              }
              onChange={(event) =>
                commitCardColor(cardMenu.card.id, event.target.value)
              }
            />
          </div>
          <CardMenuButton
            label="Excluir"
            icon={Trash2}
            destructive
            onClick={() => {
              const card = cardMenu.card;
              setCardMenu(null);
              void removeCard(card);
            }}
          />
        </div>
      ) : null}
      <SendCardDialog
        card={sendCard}
        chapters={chapters}
        open={sendCard !== null}
        onOpenChange={(open) => {
          if (!open) setSendCard(null);
        }}
      />
      <Dialog
        open={groupDialogOpen}
        onOpenChange={(open) => {
          setGroupDialogOpen(open);
          if (!open) setGroupName("");
        }}
      >
        <DialogContent
          className="sm:max-w-sm"
          onKeyDown={(event) => handleDialogEnter(event, () => void createGroup())}
        >
          <DialogHeader>
            <DialogTitle>Agrupar {selection.size} ideias</DialogTitle>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="group-name">Nome do grupo</Label>
            <Input
              id="group-name"
              ref={groupInputRef}
              value={groupName}
              onChange={(event) => setGroupName(event.target.value)}
              placeholder="Ex.: Arco principal"
            />
            <p className="text-xs text-muted-foreground">
              Arrastar qualquer card do grupo move todos juntos.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGroupDialogOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={() => void createGroup()}>Criar grupo</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={saveDialogOpen}
        onOpenChange={(open) => {
          setSaveDialogOpen(open);
          if (!open) setBoardName("");
        }}
      >
        <DialogContent
          className="sm:max-w-sm"
          onKeyDown={(event) => handleDialogEnter(event, () => void saveBoard())}
        >
          <DialogHeader>
            <DialogTitle>Criar quadro</DialogTitle>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="board-name">Nome do quadro</Label>
            <Input
              id="board-name"
              ref={boardInputRef}
              value={boardName}
              onChange={(event) => setBoardName(event.target.value)}
              placeholder="Ex.: Ato 1"
            />
            <p className="text-xs text-muted-foreground">
              O quadro criado espelha o canvas automaticamente até que outro
              quadro seja criado ou carregado. Carregar substitui o canvas —
              as ideias atuais vão para a lixeira.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveDialogOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={() => void saveBoard()}>Criar quadro</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={confirmBoard !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmBoard(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Carregar “{confirmBoard?.name}”?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Substitui as {cards.length} ideia(s) do canvas — elas vão para a
              lixeira e podem ser recuperadas lá.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const board = confirmBoard;
                setConfirmBoard(null);
                if (board) void loadBoard(board);
              }}
            >
              Carregar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog open={fichaDialogOpen} onOpenChange={setFichaDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Adicionar ficha ao canvas</DialogTitle>
          </DialogHeader>
          {characters.length === 0 && locations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Crie personagens ou locais primeiro nas seções deles.
            </p>
          ) : null}
          {characters.length > 0 ? (
            <div className="grid gap-2">
              <p className="text-xs font-medium text-muted-foreground">
                Personagens
              </p>
              <div className="grid gap-2">
                {characters.map((character) => (
                  <Button
                    key={character.id}
                    variant="outline"
                    onClick={() =>
                      void createRefCard("character", {
                        id: character.id,
                        title: character.name,
                        content: character.description,
                      })
                    }
                  >
                    <User aria-hidden />
                    {character.name}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
          {locations.length > 0 ? (
            <div className="grid gap-2">
              <p className="text-xs font-medium text-muted-foreground">
                Locais
              </p>
              <div className="grid gap-2">
                {locations.map((location) => (
                  <Button
                    key={location.id}
                    variant="outline"
                    onClick={() => void createRefCard("location", {
                        id: location.id,
                        title: location.name,
                        content: location.description,
                      })}
                  >
                    <MapPin aria-hidden />
                    {location.name}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog
        open={refPicker !== null}
        onOpenChange={(open) => {
          if (!open) setRefPicker(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {refPicker === "chapter"
                ? "Adicionar capítulo ao canvas"
                : "Adicionar cena ao canvas"}
            </DialogTitle>
          </DialogHeader>
          {refPicker === "chapter" ? (
            chapters.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Crie capítulos no Roteiro da Estrutura primeiro.
              </p>
            ) : (
              <div className="grid max-h-80 gap-2 overflow-y-auto">
                {chapters.map((chapter) => (
                  <Button
                    key={chapter.id}
                    variant="outline"
                    onClick={() =>
                      void createRefCard("chapter", {
                        id: chapter.id,
                        title: chapter.title,
                      })
                    }
                  >
                    <BookOpen aria-hidden />
                    {chapter.title}
                  </Button>
                ))}
              </div>
            )
          ) : scenes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma cena ainda. Crie cenas na aba Cenas da Estrutura.
            </p>
          ) : (
            <div className="grid max-h-80 gap-2 overflow-y-auto">
              {scenes.map((scene) => (
                <Button
                  key={scene.id}
                  variant="outline"
                  onClick={() =>
                    void createRefCard("scene", {
                      id: scene.id,
                      title: scene.title,
                      content: scene.summary,
                    })
                  }
                >
                  <Clapperboard aria-hidden />
                  {scene.title}
                </Button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
      <MentionSheet
        target={fichaTarget}
        backToTextSeconds={0}
        backToTextEnabled={false}
        onBackToText={() => undefined}
        onEdit={(target) =>
          router.push(
            target.type === "character"
              ? `/characters?character=${target.id}`
              : `/world?location=${target.id}`,
          )
        }
        onOpenChange={(open) => {
          if (!open) setFichaTarget(null);
        }}
      />
    </div>
  );
}

/** Snapshot dos cards atuais; `key` = id atual (remapeia links ao carregar). */
