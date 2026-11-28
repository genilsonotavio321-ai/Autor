"use client";

import {
  useEffect,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";

import type { EntityId } from "@/shared/types/database";

import { boundsOf, type Camera, type WorldRect } from "../domain/canvas-camera";
import type { CardRect } from "./canvas-geometry";

/** Dimensões fixas do minimapa em px de tela. */
const MINIMAP_WIDTH = 180;
const MINIMAP_HEIGHT = 120;
const MINIMAP_PADDING = 8;

interface CanvasMinimapProps {
  boardRef: RefObject<HTMLDivElement | null>;
  /** Retângulos dos nodes em coordenadas do mundo. */
  rects: Record<EntityId, CardRect>;
  subscribe: (listener: () => void) => () => void;
  getCamera: () => Camera;
  /** Centra a câmera num ponto do mundo. */
  onNavigate: (worldX: number, worldY: number) => void;
}

/**
 * Minimapa SVG do canvas: mostra os nodes, o retângulo visível e navega por
 * clique. Clicar num node centra nele; clicar no vazio centra no ponto.
 * Redesenha ao mover a câmera (subscribe) e ao redimensionar o board.
 */
export function CanvasMinimap({
  boardRef,
  rects,
  subscribe,
  getCamera,
  onNavigate,
}: CanvasMinimapProps) {
  const [, bump] = useState(0);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });

  // Câmera mudou (pan/zoom): redesenha.
  useEffect(() => subscribe(() => bump((value) => value + 1)), [subscribe]);

  // Tamanho do board (define o retângulo visível).
  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const measure = () =>
      setViewport({ width: board.clientWidth, height: board.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => observer.disconnect();
  }, [boardRef]);

  const cam = getCamera();
  const visible: WorldRect = {
    x: cam.x,
    y: cam.y,
    width: viewport.width > 0 ? viewport.width / cam.zoom : 1,
    height: viewport.height > 0 ? viewport.height / cam.zoom : 1,
  };

  const entries = Object.entries(rects) as Array<[EntityId, CardRect]>;
  const bounds = boundsOf([...entries.map(([, rect]) => rect), visible]) ?? visible;
  const spanW = Math.max(1, bounds.width);
  const spanH = Math.max(1, bounds.height);
  const scale = Math.min(
    (MINIMAP_WIDTH - MINIMAP_PADDING * 2) / spanW,
    (MINIMAP_HEIGHT - MINIMAP_PADDING * 2) / spanH,
  );
  const offsetX = (MINIMAP_WIDTH - spanW * scale) / 2 - bounds.x * scale;
  const offsetY = (MINIMAP_HEIGHT - spanH * scale) / 2 - bounds.y * scale;
  const mapX = (x: number) => offsetX + x * scale;
  const mapY = (y: number) => offsetY + y * scale;

  function handleClick(event: ReactMouseEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const worldX = (event.clientX - box.left - offsetX) / scale;
    const worldY = (event.clientY - box.top - offsetY) / scale;
    // Clique que cai num node centra no centro dele; no vazio, no ponto.
    const hit = entries.find(([, rect]) => {
      return (
        worldX >= rect.x &&
        worldX <= rect.x + rect.width &&
        worldY >= rect.y &&
        worldY <= rect.y + rect.height
      );
    });
    if (hit) {
      const rect = hit[1];
      onNavigate(rect.x + rect.width / 2, rect.y + rect.height / 2);
    } else {
      onNavigate(worldX, worldY);
    }
  }

  return (
    <div
      data-slot="canvas-minimap"
      className="absolute bottom-3 left-3 z-30 rounded-xl border border-border/70 bg-card/90 p-1 shadow-lg backdrop-blur"
    >
      <svg
        width={MINIMAP_WIDTH}
        height={MINIMAP_HEIGHT}
        role="img"
        aria-label="Minimapa do canvas"
        onClick={handleClick}
        className="cursor-pointer rounded-lg bg-muted/40"
      >
        {entries.map(([id, rect]) => (
          <rect
            key={id}
            x={mapX(rect.x)}
            y={mapY(rect.y)}
            width={Math.max(1, rect.width * scale)}
            height={Math.max(1, rect.height * scale)}
            className="fill-muted-foreground/40"
            rx={1}
          />
        ))}
        <rect
          x={mapX(visible.x)}
          y={mapY(visible.y)}
          width={Math.max(1, visible.width * scale)}
          height={Math.max(1, visible.height * scale)}
          fill="none"
          strokeWidth={1.5}
          strokeDasharray="3 2"
          className="stroke-primary"
        />
      </svg>
    </div>
  );
}
