/**
 * Câmera de canvas: um plano infinito com pan e zoom.
 *
 * Modelo (o mesmo do Obsidian): a câmera guarda o ponto do *mundo* que está no
 * canto superior esquerdo do viewport, mais o zoom. Nada de container rolável —
 * a cena inteira vive num único `transform`, então mover/zoomar é trabalho de
 * compositor, sem reflow e sem `scrollLeft` clampado pelo navegador.
 *
 *   screen = (world - cam) * zoom
 *   world  = cam + screen / zoom
 */

/** Câmera: ponto do mundo no canto sup-esq do viewport + fator de zoom. */
export type Camera = { x: number; y: number; zoom: number };

/** Ponto em qualquer dos dois espaços (a matemática é a mesma). */
export type Point = { x: number; y: number };

/** Retângulo em coordenadas do mundo. */
export type WorldRect = { x: number; y: number; width: number; height: number };

/** Plano infinito pede alcance maior que o antigo 0.5–2. */
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;

/** Câmera inicial: 1:1, deslocada para o conteúdo não colar na borda. */
export const DEFAULT_CAMERA: Camera = { x: -48, y: -48, zoom: 1 };

/** Passo da grade de pontos, em unidades do mundo. */
export const GRID_STEP = 24;

/** Passo visual mínimo da grade em px de tela (abaixo disso os pontos somem). */
export const GRID_MIN_STEP_PX = 12;

/**
 * Ajusta um valor ao múltiplo de `step` mais próximo (snap à grade).
 * Usado no drop do arraste: desktop com Shift, celular automático.
 */
export function snapToGrid(value: number, step = GRID_STEP): number {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) {
    return value;
  }
  return Math.round(value / step) * step;
}

/** Estilo derivado da grade para uma câmera (aplicado no DOM pelo `paint`). */
export interface GridStyle {
  backgroundImage: string;
  backgroundSize: string;
  backgroundPosition: string;
  opacity: number;
}

/**
 * Grade de pontos adaptativa: multiplica o passo do mundo (24 → 48 → 96…) até
 * sobrar pelo menos {@link GRID_MIN_STEP_PX} px entre pontos na tela. Sem isso,
 * no zoom afastado o passo visual cai a ~2 px e a malha vira uma mancha branca.
 * O raio acompanha o zoom e a grade some suavemente abaixo de 0,5×.
 */
export function gridStyleFor(cam: Camera): GridStyle {
  let worldStep = GRID_STEP;
  while (worldStep * cam.zoom < GRID_MIN_STEP_PX) worldStep *= 2;
  const screenStep = worldStep * cam.zoom;
  const radius = Math.min(1.6, Math.max(0.6, 0.35 + cam.zoom * 0.75));
  const opacity = cam.zoom < 0.5 ? Math.max(0.28, cam.zoom / 0.5) : 1;
  return {
    backgroundImage: `radial-gradient(circle, color-mix(in oklch, var(--muted-foreground) 35%, transparent) ${radius}px, transparent ${radius}px)`,
    backgroundSize: `${screenStep}px ${screenStep}px`,
    backgroundPosition: `${-cam.x * cam.zoom}px ${-cam.y * cam.zoom}px`,
    opacity,
  };
}

export function clampZoom(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

/** Ponto do mundo sob uma coordenada de tela relativa ao viewport. */
export function screenToWorld(cam: Camera, sx: number, sy: number): Point {
  return { x: cam.x + sx / cam.zoom, y: cam.y + sy / cam.zoom };
}

/** Coordenada de tela (relativa ao viewport) de um ponto do mundo. */
export function worldToScreen(cam: Camera, wx: number, wy: number): Point {
  return { x: (wx - cam.x) * cam.zoom, y: (wy - cam.y) * cam.zoom };
}

/**
 * Desloca a cena por um delta em px de tela (positivo = conteúdo para a
 * direita/baixo), como se o ponteiro tivesse arrastado o plano.
 */
export function panScreen(cam: Camera, dx: number, dy: number): Camera {
  return { x: cam.x - dx / cam.zoom, y: cam.y - dy / cam.zoom, zoom: cam.zoom };
}

/**
 * Zoom ancorado num ponto de tela: o ponto do mundo sob o cursor fica parado.
 * É o que faz o pinch/ctrl+roda parecer colado no dedo.
 */
export function zoomAt(
  cam: Camera,
  factor: number,
  sx: number,
  sy: number,
): Camera {
  const zoom = clampZoom(cam.zoom * factor);
  if (zoom === cam.zoom) return cam;
  const world = screenToWorld(cam, sx, sy);
  return { x: world.x - sx / zoom, y: world.y - sy / zoom, zoom };
}

/** Zoom com fator absoluto (botões, atalhos), ancorado no centro do viewport. */
export function zoomTo(
  cam: Camera,
  zoom: number,
  viewportWidth: number,
  viewportHeight: number,
): Camera {
  const next = clampZoom(zoom);
  if (next === cam.zoom) return cam;
  return zoomAt(cam, next / cam.zoom, viewportWidth / 2, viewportHeight / 2);
}

/** Retângulo visível do mundo (para culling, minimapa, fit). */
export function visibleWorldRect(
  cam: Camera,
  viewportWidth: number,
  viewportHeight: number,
): WorldRect {
  return {
    x: cam.x,
    y: cam.y,
    width: viewportWidth / cam.zoom,
    height: viewportHeight / cam.zoom,
  };
}

/** Caixa que contém todos os retângulos; `null` se a lista estiver vazia. */
export function boundsOf(
  rects: Iterable<WorldRect>,
): WorldRect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let found = false;
  for (const rect of rects) {
    found = true;
    if (rect.x < minX) minX = rect.x;
    if (rect.y < minY) minY = rect.y;
    if (rect.x + rect.width > maxX) maxX = rect.x + rect.width;
    if (rect.y + rect.height > maxY) maxY = rect.y + rect.height;
  }
  if (!found) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Câmera que enquadra todos os retângulos com uma folga em px de tela.
 * Retângulos vazios devolvem `null` — o chamador fica com a câmera atual.
 */
export function fitBounds(
  rects: Iterable<WorldRect>,
  viewportWidth: number,
  viewportHeight: number,
  padding = 48,
): Camera | null {
  const bounds = boundsOf(rects);
  if (!bounds) return null;
  if (viewportWidth <= 0 || viewportHeight <= 0) return null;
  const usableW = Math.max(1, viewportWidth - padding * 2);
  const usableH = Math.max(1, viewportHeight - padding * 2);
  const raw = Math.min(
    bounds.width > 0 ? usableW / bounds.width : MAX_ZOOM,
    bounds.height > 0 ? usableH / bounds.height : MAX_ZOOM,
  );
  const zoom = clampZoom(Math.min(raw, 1.5));
  return {
    x: bounds.x + bounds.width / 2 - viewportWidth / 2 / zoom,
    y: bounds.y + bounds.height / 2 - viewportHeight / 2 / zoom,
    zoom,
  };
}

/** Normaliza `WheelEvent.deltaMode` para px. */
export function wheelDeltaToPixels(
  delta: number,
  deltaMode: number,
  viewportHeight: number,
): number {
  if (deltaMode === 1) return delta * 16;
  if (deltaMode === 2) return delta * viewportHeight;
  return delta;
}

/** Transform CSS do layer de mundo para uma câmera. */
export function worldTransform(cam: Camera): string {
  return `translate3d(${-cam.x * cam.zoom}px, ${-cam.y * cam.zoom}px, 0) scale(${cam.zoom})`;
}
