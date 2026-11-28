import { describe, expect, it } from "vitest";

import {
  DEFAULT_CAMERA,
  GRID_MIN_STEP_PX,
  MAX_ZOOM,
  MIN_ZOOM,
  boundsOf,
  clampZoom,
  fitBounds,
  gridStyleFor,
  panScreen,
  screenToWorld,
  snapToGrid,
  visibleWorldRect,
  wheelDeltaToPixels,
  worldToScreen,
  worldTransform,
  zoomAt,
  zoomTo,
  type Camera,
} from "@/features/creativity/domain/canvas-camera";

const CAM: Camera = { x: 120, y: -40, zoom: 2 };

describe("canvas-camera", () => {
  it("converte tela ↔ mundo sem perder o ponto", () => {
    const world = screenToWorld(CAM, 300, 150);
    expect(world).toEqual({ x: 270, y: 35 });
    const back = worldToScreen(CAM, world.x, world.y);
    expect(back.x).toBeCloseTo(300);
    expect(back.y).toBeCloseTo(150);
  });

  it("pan em px de tela anda o mundo dividido pelo zoom", () => {
    const next = panScreen(CAM, 100, -20);
    expect(next).toEqual({ x: 70, y: -30, zoom: 2 });
  });

  it("zoom ancorado mantém o ponto sob o cursor parado", () => {
    const anchor = { x: 480, y: 260 };
    const before = screenToWorld(CAM, anchor.x, anchor.y);
    const zoomed = zoomAt(CAM, 1.5, anchor.x, anchor.y);
    const after = screenToWorld(zoomed, anchor.x, anchor.y);
    expect(zoomed.zoom).toBe(3);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("zoom respeita os limites do plano infinito", () => {
    expect(clampZoom(0)).toBe(1);
    expect(clampZoom(-4)).toBe(1);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(0.0001)).toBe(MIN_ZOOM);
    // No teto, zoomAt não mexe na câmera.
    const maxed: Camera = { x: 0, y: 0, zoom: MAX_ZOOM };
    expect(zoomAt(maxed, 2, 10, 10)).toBe(maxed);
  });

  it("zoomTo ancora no centro do viewport", () => {
    const next = zoomTo(CAM, 1, 800, 600);
    const centerBefore = screenToWorld(CAM, 400, 300);
    const centerAfter = screenToWorld(next, 400, 300);
    expect(next.zoom).toBe(1);
    expect(centerAfter.x).toBeCloseTo(centerBefore.x);
    expect(centerAfter.y).toBeCloseTo(centerBefore.y);
  });

  it("enquadra todos os nodes com folga", () => {
    const rects = [
      { x: 0, y: 0, width: 200, height: 100 },
      { x: 600, y: 400, width: 200, height: 100 },
    ];
    const bounds = boundsOf(rects);
    expect(bounds).toEqual({ x: 0, y: 0, width: 800, height: 500 });

    const cam = fitBounds(rects, 800, 600, 0);
    expect(cam).not.toBeNull();
    const visible = visibleWorldRect(cam!, 800, 600);
    expect(visible.x).toBeLessThanOrEqual(0);
    expect(visible.y).toBeLessThanOrEqual(0);
    expect(visible.x + visible.width).toBeGreaterThanOrEqual(800);
    expect(visible.y + visible.height).toBeGreaterThanOrEqual(500);
  });

  it("fit de lista vazia não move a câmera", () => {
    expect(fitBounds([], 800, 600)).toBeNull();
    expect(boundsOf([])).toBeNull();
  });

  it("normaliza deltaMode do wheel para px", () => {
    expect(wheelDeltaToPixels(3, 0, 900)).toBe(3);
    expect(wheelDeltaToPixels(3, 1, 900)).toBe(48);
    expect(wheelDeltaToPixels(1, 2, 900)).toBe(900);
  });

  it("gera o transform do layer de mundo", () => {
    expect(worldTransform(DEFAULT_CAMERA)).toBe(
      "translate3d(48px, 48px, 0) scale(1)",
    );
  });

  it("grade adapta o passo para não virar mancha no zoom afastado", () => {
    // Zoom normal: passo do mundo 24.
    const normal = gridStyleFor({ x: 0, y: 0, zoom: 1 });
    expect(normal.backgroundSize).toBe("24px 24px");
    expect(normal.opacity).toBe(1);

    // Zoom mínimo: o passo dobra até sobrar >= 12px na tela.
    const far = gridStyleFor({ x: 0, y: 0, zoom: MIN_ZOOM });
    const step = Number.parseFloat(far.backgroundSize);
    expect(step).toBeGreaterThanOrEqual(GRID_MIN_STEP_PX);
    // 24 × 2 × 2 × 2 = 192 no mundo → 19,2 px de tela em 0,1×.
    expect(step).toBeCloseTo(19.2);
    // Abaixo de 0,5× a grade esmaece.
    expect(far.opacity).toBeLessThan(1);
    expect(far.opacity).toBeGreaterThan(0.2);
  });

  it("snap ajusta ao múltiplo de 24 mais próximo", () => {
    expect(snapToGrid(0)).toBe(0);
    expect(snapToGrid(11)).toBe(0);
    expect(snapToGrid(13)).toBe(24);
    expect(snapToGrid(-11)).toBe(-0);
    expect(snapToGrid(100)).toBe(96);
    expect(snapToGrid(37, 48)).toBe(48);
    // Valores inválidos voltam intactos.
    expect(snapToGrid(Number.NaN)).toBeNaN();
    expect(snapToGrid(10, 0)).toBe(10);
  });
});
