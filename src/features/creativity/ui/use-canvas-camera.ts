"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

import {
  DEFAULT_CAMERA,
  clampZoom,
  fitBounds,
  gridStyleFor,
  panScreen,
  screenToWorld,
  wheelDeltaToPixels,
  worldTransform,
  zoomAt,
  zoomTo,
  type Camera,
  type Point,
  type WorldRect,
} from "../domain/canvas-camera";

/** Inércia do pan: multiplicador por frame e corte de velocidade (px/ms). */
const FLING_FRICTION = 0.93;
const FLING_MIN_SPEED = 0.015;
/** Distância mínima entre dois dedos para o pinch começar (evita tap duplo). */
const PINCH_START_PX = 24;
/** Movimento (px) sobre um card antes de o canvas assumir o ponteiro (touch). */
const CARD_TAKEOVER_SLOP = 8;
/** Sensibilidade do ctrl+roda / pinch do trackpad. */
const WHEEL_ZOOM_RATE = 0.0015;

interface UseCanvasCameraOptions {
  /** Chave de persistência (a câmera volta igual ao reabrir o projeto). */
  storageKey?: string;
  /** Dois dedos chegaram: o gesto de node em andamento deve ser cancelado. */
  onPinchStart?: () => void;
}

interface PointerSample {
  x: number;
  y: number;
  t: number;
}

/**
 * Câmera de canvas com pan, zoom, pinch e inércia — sem container rolável.
 *
 * O estado vive num ref e é aplicado direto no DOM (`transform` + grade), então
 * arrastar o plano não re-renderiza nenhum card. Só mudança de *zoom* sobe para
 * o React, porque as alças dos nodes compensam a escala.
 */
export function useCanvasCamera(
  viewportRef: RefObject<HTMLDivElement | null>,
  worldRef: RefObject<HTMLDivElement | null>,
  gridRef: RefObject<HTMLDivElement | null>,
  options: UseCanvasCameraOptions = {},
) {
  const [zoom, setZoomState] = useState(DEFAULT_CAMERA.zoom);
  const cameraRef = useRef<Camera>(DEFAULT_CAMERA);
  const zoomStateRef = useRef(DEFAULT_CAMERA.zoom);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const spaceHeldRef = useRef(false);
  const pinchActiveRef = useRef(false);
  // Quando true, um card dono do ponteiro (hold armado) bloqueia o pan.
  const cardCaptureRef = useRef(false);
  const listenersRef = useRef<Set<() => void>>(new Set());
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const notify = useCallback(() => {
    listenersRef.current.forEach((listener) => listener());
  }, []);

  const paint = useCallback(() => {
    const cam = cameraRef.current;
    const world = worldRef.current;
    if (world) world.style.transform = worldTransform(cam);
    const grid = gridRef.current;
    if (grid) {
      const style = gridStyleFor(cam);
      grid.style.backgroundImage = style.backgroundImage;
      grid.style.backgroundSize = style.backgroundSize;
      grid.style.backgroundPosition = style.backgroundPosition;
      grid.style.opacity = String(style.opacity);
    }
  }, [worldRef, gridRef]);

  const scheduleSave = useCallback(() => {
    const key = optionsRef.current.storageKey;
    if (!key) return;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      try {
        localStorage.setItem(key, JSON.stringify(cameraRef.current));
      } catch {
        // storage cheio/bloqueado: a câmera volta ao padrão, sem quebrar.
      }
    }, 300);
  }, []);

  const commit = useCallback(
    (next: Camera) => {
      const cam = cameraRef.current;
      if (cam.x === next.x && cam.y === next.y && cam.zoom === next.zoom) {
        return;
      }
      cameraRef.current = next;
      paint();
      if (next.zoom !== zoomStateRef.current) {
        zoomStateRef.current = next.zoom;
        setZoomState(next.zoom);
      }
      scheduleSave();
      notify();
    },
    [paint, scheduleSave, notify],
  );

  const commitRef = useRef(commit);
  commitRef.current = commit;

  /** Aplica um deslocamento em px de tela (conteúdo para dx/dy). */
  const panByScreen = useCallback(
    (dx: number, dy: number) => {
      commit(panScreen(cameraRef.current, dx, dy));
    },
    [commit],
  );

  // Restaura a câmera salva e pinta o primeiro frame.
  useLayoutEffect(() => {
    const key = optionsRef.current.storageKey;
    if (key) {
      try {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<Camera>;
          if (
            typeof parsed.x === "number" &&
            typeof parsed.y === "number" &&
            typeof parsed.zoom === "number" &&
            Number.isFinite(parsed.x) &&
            Number.isFinite(parsed.y) &&
            Number.isFinite(parsed.zoom)
          ) {
            cameraRef.current = {
              x: parsed.x,
              y: parsed.y,
              zoom: clampZoom(parsed.zoom),
            };
            zoomStateRef.current = cameraRef.current.zoom;
            setZoomState(cameraRef.current.zoom);
          }
        }
      } catch {
        // valor corrompido: segue com a câmera padrão.
      }
    }
    paint();
  }, [paint]);

  // Espaço pressionado: ponteiro vira pan mesmo em cima de um node.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      const element = event.target as HTMLElement | null;
      if (
        element &&
        (element.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
      ) {
        return;
      }
      event.preventDefault();
      spaceHeldRef.current = true;
    };
    const stop = () => {
      spaceHeldRef.current = false;
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", stop);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", stop);
      window.removeEventListener("blur", stop);
    };
  }, []);

  // Roda do mouse / trackpad: pan por padrão, zoom com ctrl/cmd.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    /** Elemento rolável sob o cursor que ainda pode rolar naquela direção. */
    const scrollableUnder = (target: EventTarget | null, dy: number) => {
      let element = target instanceof Element ? target : null;
      while (element && element !== viewport) {
        if (element instanceof HTMLElement) {
          const overflowY = getComputedStyle(element).overflowY;
          if (
            (overflowY === "auto" || overflowY === "scroll") &&
            element.scrollHeight > element.clientHeight + 1
          ) {
            const canDown =
              dy > 0 &&
              element.scrollTop + element.clientHeight <
                element.scrollHeight - 1;
            const canUp = dy < 0 && element.scrollTop > 0;
            if (canDown || canUp) return true;
          }
        }
        element = element.parentElement;
      }
      return false;
    };

    const onWheel = (event: WheelEvent) => {
      const rect = viewport.getBoundingClientRect();
      const deltaX = wheelDeltaToPixels(
        event.deltaX,
        event.deltaMode,
        rect.height,
      );
      const deltaY = wheelDeltaToPixels(
        event.deltaY,
        event.deltaMode,
        rect.height,
      );

      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const factor = Math.exp(-deltaY * WHEEL_ZOOM_RATE);
        commitRef.current(
          zoomAt(
            cameraRef.current,
            factor,
            event.clientX - rect.left,
            event.clientY - rect.top,
          ),
        );
        return;
      }

      // Card com conteúdo rolável dono da roda: a página não se mexe, o
      // texto rola, e só quando acaba o canvas assume.
      if (scrollableUnder(event.target, deltaY)) return;

      event.preventDefault();
      if (event.shiftKey && deltaX === 0) {
        commitRef.current(panScreen(cameraRef.current, -deltaY, 0));
        return;
      }
      commitRef.current(panScreen(cameraRef.current, -deltaX, -deltaY));
    };

    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [viewportRef]);

  // Duplo clique no fundo = zoom no ponto (Alt inverte para afastar).
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onDoubleClick = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-card-id]")
      ) {
        return;
      }
      const rect = viewport.getBoundingClientRect();
      commitRef.current(
        zoomAt(
          cameraRef.current,
          event.altKey ? 1 / 1.6 : 1.6,
          event.clientX - rect.left,
          event.clientY - rect.top,
        ),
      );
    };
    viewport.addEventListener("dblclick", onDoubleClick);
    return () => viewport.removeEventListener("dblclick", onDoubleClick);
  }, [viewportRef]);

  // Atalhos de zoom fora de campos de texto: + / - / 0.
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
      if (document.querySelector("[role='dialog']")) return;
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      const center = { x: rect.width / 2, y: rect.height / 2 };
      if (event.key === "+" || event.key === "=") {
        commitRef.current(zoomAt(cameraRef.current, 1.25, center.x, center.y));
      } else if (event.key === "-" || event.key === "_") {
        commitRef.current(
          zoomAt(cameraRef.current, 1 / 1.25, center.x, center.y),
        );
      } else if (event.key === "0") {
        commitRef.current(
          zoomTo(cameraRef.current, 1, rect.width, rect.height),
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewportRef]);

  // Ponteiro: pan de fundo (com inércia) e pinch de dois dedos.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const pointers = new Map<number, PointerSample>();
    let mode: "idle" | "card" | "pan" | "pinch" = "idle";
    let panPointer = -1;
    let panIsTouch = false;
    let lastPan: Point = { x: 0, y: 0 };
    let velocity: Point = { x: 0, y: 0 };
    let lastMoveTime = 0;
    let pinch: {
      distance: number;
      camera: Camera;
      anchor: Point;
      midpoint: Point;
    } | null = null;
    let flingFrame = 0;

    const stopFling = () => {
      if (flingFrame) cancelAnimationFrame(flingFrame);
      flingFrame = 0;
      velocity = { x: 0, y: 0 };
    };

    const startFling = () => {
      if (Math.hypot(velocity.x, velocity.y) < FLING_MIN_SPEED) return;
      const step = () => {
        velocity = {
          x: velocity.x * FLING_FRICTION,
          y: velocity.y * FLING_FRICTION,
        };
        if (Math.hypot(velocity.x, velocity.y) < FLING_MIN_SPEED) {
          flingFrame = 0;
          return;
        }
        // px/ms → px/frame (~16ms).
        commitRef.current(
          panScreen(
            cameraRef.current,
            velocity.x * 16,
            velocity.y * 16,
          ),
        );
        flingFrame = requestAnimationFrame(step);
      };
      flingFrame = requestAnimationFrame(step);
    };

    const localPoint = (clientX: number, clientY: number): Point => {
      const rect = viewport.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    };

    const pointerList = () => [...pointers.values()];
    const distance = () => {
      const [a, b] = pointerList();
      return Math.hypot(a!.x - b!.x, a!.y - b!.y);
    };
    const midpointClient = (): Point => {
      const [a, b] = pointerList();
      return { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
    };

    const beginPinch = () => {
      if (pointers.size !== 2 || distance() < PINCH_START_PX) return;
      const midClient = midpointClient();
      const mid = localPoint(midClient.x, midClient.y);
      const camera = cameraRef.current;
      pinch = {
        distance: distance(),
        camera,
        anchor: screenToWorld(camera, mid.x, mid.y),
        midpoint: mid,
      };
      mode = "pinch";
      pinchActiveRef.current = true;
      optionsRef.current.onPinchStart?.();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button > 1) return;
      stopFling();
      pointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
        t: performance.now(),
      });

      if (pointers.size === 2) {
        beginPinch();
        return;
      }
      if (pointers.size > 2) return;

      // O node tem gesto próprio: só vira pan com Espaço ou botão do meio.
      const onCard =
        event.target instanceof Element &&
        event.target.closest("[data-card-id]") !== null;
      // Alças/botões internos do card são donos do ponteiro (link/resize).
      const onControl =
        event.target instanceof Element &&
        event.target.closest("button, a, input, textarea, select") !== null;
      const forcePan = spaceHeldRef.current || event.button === 1;
      if (onCard && onControl) return;
      if (onCard && !forcePan) {
        // Mouse: o card é dono do ponteiro (arrasta de imediato). Toque: o
        // canvas é priorizado — só assume se o dedo andar antes do hold.
        if (event.pointerType === "mouse") return;
        mode = "card";
        panPointer = event.pointerId;
        panIsTouch = true;
        lastPan = { x: event.clientX, y: event.clientY };
        lastMoveTime = performance.now();
        velocity = { x: 0, y: 0 };
        return;
      }

      mode = "pan";
      panPointer = event.pointerId;
      panIsTouch = event.pointerType !== "mouse";
      lastPan = { x: event.clientX, y: event.clientY };
      lastMoveTime = performance.now();
      velocity = { x: 0, y: 0 };
      if (event.button === 1) event.preventDefault();
      if (spaceHeldRef.current) event.preventDefault();
    };

    const onPointerMove = (event: PointerEvent) => {
      const sample = pointers.get(event.pointerId);
      if (!sample) return;
      sample.x = event.clientX;
      sample.y = event.clientY;
      sample.t = performance.now();

      if (mode === "pinch") {
        if (pointers.size < 2 || !pinch) return;
        const mid = localPoint(
          midpointClient().x,
          midpointClient().y,
        );
        const nextZoom = clampZoom(
          (pinch.camera.zoom * distance()) / pinch.distance,
        );
        commitRef.current({
          x: pinch.anchor.x - mid.x / nextZoom,
          y: pinch.anchor.y - mid.y / nextZoom,
          zoom: nextZoom,
        });
        return;
      }

      if (mode === "card" && event.pointerId === panPointer) {
        // Toque sobre um card: nada de pan até o dedo andar. Se andar antes
        // do hold, o canvas assume (o card cancela por cancelOnMoveBeforeHold).
        if (cardCaptureRef.current) return;
        const moved = Math.hypot(
          event.clientX - lastPan.x,
          event.clientY - lastPan.y,
        );
        if (moved <= CARD_TAKEOVER_SLOP) return;
        mode = "pan";
        panPointer = event.pointerId;
        lastPan = { x: event.clientX, y: event.clientY };
        lastMoveTime = performance.now();
        velocity = { x: 0, y: 0 };
        return;
      }

      // Depois do pinch, `panPointer = -1`: qualquer dedo restante faz pan.
      if (
        mode !== "pan" ||
        (panPointer !== -1 && event.pointerId !== panPointer)
      ) {
        return;
      }
      if (panPointer === -1) panPointer = event.pointerId;
      const now = performance.now();
      const dx = event.clientX - lastPan.x;
      const dy = event.clientY - lastPan.y;
      const dt = Math.max(1, now - lastMoveTime);
      // Média móvel: um solavanco no fim não vira um fling absurdo.
      velocity = {
        x: velocity.x * 0.6 + (dx / dt) * 0.4,
        y: velocity.y * 0.6 + (dy / dt) * 0.4,
      };
      lastPan = { x: event.clientX, y: event.clientY };
      lastMoveTime = now;
      commitRef.current(panScreen(cameraRef.current, dx, dy));
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;

      if (mode === "pinch") {
        if (pointers.size < 2) {
          pinch = null;
          pinchActiveRef.current = false;
          if (pointers.size === 1) {
            const [remaining] = pointerList();
            mode = "pan";
            panPointer = -1;
            lastPan = { x: remaining!.x, y: remaining!.y };
            lastMoveTime = performance.now();
            velocity = { x: 0, y: 0 };
          } else {
            mode = "idle";
          }
        }
        return;
      }

      if (mode === "card" && panPointer === event.pointerId) {
        mode = "idle";
        panPointer = -1;
        return;
      }

      if (mode === "pan" && (panPointer === event.pointerId || panPointer === -1)) {
        mode = "idle";
        panPointer = -1;
        // Toque que solta parado não ganha inércia; mouse nunca desliza.
        if (!panIsTouch || performance.now() - lastMoveTime > 80) {
          velocity = { x: 0, y: 0 };
        }
        startFling();
      }
    };

    const onPointerCancel = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      if (pointers.size === 0) {
        mode = "idle";
        pinch = null;
        pinchActiveRef.current = false;
        panPointer = -1;
      }
    };

    const onBlur = () => {
      pointers.clear();
      mode = "idle";
      pinch = null;
      pinchActiveRef.current = false;
      panPointer = -1;
      stopFling();
    };

    /**
     * O canvas é dono de todo toque fora de campos editáveis. Sem barrar o
     * gesto nativo, o Chrome assume o primeiro move como rolagem e dispara
     * `pointercancel` — o pan sobre um card morria no primeiro pixel.
     */
    const onTouchStart = (event: TouchEvent) => {
      if (!event.cancelable) return;
      const target =
        event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable='true'], .ProseMirror",
        )
      ) {
        return;
      }
      event.preventDefault();
    };

    viewport.addEventListener("touchstart", onTouchStart, {
      passive: false,
    });
    viewport.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("blur", onBlur);
    return () => {
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("blur", onBlur);
      stopFling();
    };
  }, [viewportRef]);

  const zoomBy = useCallback(
    (factor: number) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      commit(
        zoomAt(cameraRef.current, factor, rect.width / 2, rect.height / 2),
      );
    },
    [commit, viewportRef],
  );

  const setZoom = useCallback(
    (value: number) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      commit(zoomTo(cameraRef.current, value, rect.width, rect.height));
    },
    [commit, viewportRef],
  );

  const resetView = useCallback(() => {
    commit({ ...DEFAULT_CAMERA });
  }, [commit]);

  /** Centra a câmera num ponto do mundo, mantendo o zoom atual. */
  const centerOn = useCallback(
    (worldX: number, worldY: number) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      const cam = cameraRef.current;
      commit({
        x: worldX - rect.width / 2 / cam.zoom,
        y: worldY - rect.height / 2 / cam.zoom,
        zoom: cam.zoom,
      });
    },
    [commit, viewportRef],
  );

  const subscribe = useCallback((listener: () => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const getCamera = useCallback(() => cameraRef.current, []);

  /** Enquadra todos os retângulos do mundo no viewport. */
  const fitTo = useCallback(
    (rects: Iterable<WorldRect>) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      const next = fitBounds(rects, rect.width, rect.height);
      if (next) commit(next);
    },
    [commit, viewportRef],
  );

  /** Converte um ponto de tela (clientX/Y) para coordenadas do mundo. */
  const clientToWorld = useCallback((clientX: number, clientY: number) => {
    const viewport = viewportRef.current;
    const camera = cameraRef.current;
    if (!viewport) return { x: clientX, y: clientY };
    const rect = viewport.getBoundingClientRect();
    return screenToWorld(camera, clientX - rect.left, clientY - rect.top);
  }, [viewportRef]);

  return {
    zoom,
    cameraRef,
    spaceHeldRef,
    pinchActiveRef,
    cardCaptureRef,
    paint,
    zoomBy,
    setZoom,
    resetView,
    centerOn,
    fitTo,
    panByScreen,
    clientToWorld,
    subscribe,
    getCamera,
  };
}

export type CanvasCamera = ReturnType<typeof useCanvasCamera>;
