import { downloadBlob } from "@/features/export/infra/download";

import { GRID_STEP, boundsOf, type WorldRect } from "./canvas-camera";

/** Folga em px em volta do conteúdo exportado. */
const EXPORT_PADDING = 48;

/** Escala do PNG (2× = nítido em telas retina). */
const EXPORT_SCALE = 2;

const SVG_NS = "http://www.w3.org/2000/svg";
const XHTML_NS = "http://www.w3.org/1999/xhtml";

interface ExportBoardOptions {
  /** Nome do arquivo (sem extensão). */
  name?: string;
  /** Cor de fundo herdada do board. */
  background?: string;
}

/** Reúne o CSS da página para o documento isolado dentro do SVG. */
function pageCss(): string {
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      chunks.push(
        Array.from(sheet.cssRules)
          .map((rule) => rule.cssText)
          .join("\n"),
      );
    } catch {
      // Folha cross-origin: o navegador não deixa ler; seguir sem ela.
    }
  }
  return chunks.join("\n");
}

/**
 * Exporta o quadro inteiro como PNG.
 *
 * O canvas vive num layer transformado pela câmera (pan/zoom), então o
 * elemento visível não cobre o quadro todo. Clonamos o layer num documento
 * SVG/foreignObject em 1:1, com o CSS da página embutido — o navegador
 * rasteriza o próprio CSS (incluindo oklch/color-mix do Tailwind v4, que o
 * html2canvas não entende) — e desenhamos o resultado em 2× no canvas.
 */
export async function exportBoardPng(
  content: HTMLElement,
  rects: Iterable<WorldRect>,
  options: ExportBoardOptions = {},
): Promise<void> {
  const bounds = boundsOf(rects);
  if (!bounds) return;
  const width = Math.ceil(bounds.width + EXPORT_PADDING * 2);
  const height = Math.ceil(bounds.height + EXPORT_PADDING * 2);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return;
  }

  const wrapper = document.createElementNS(XHTML_NS, "div");
  wrapper.style.width = `${width}px`;
  wrapper.style.height = `${height}px`;
  wrapper.style.overflow = "hidden";
  wrapper.style.background = options.background || "#ffffff";
  wrapper.style.position = "relative";

  const grid = document.createElementNS(XHTML_NS, "div");
  grid.style.position = "absolute";
  grid.style.inset = "0";
  grid.style.backgroundImage =
    "radial-gradient(circle, rgba(120,120,120,0.35) 1px, transparent 1px)";
  grid.style.backgroundSize = `${GRID_STEP}px ${GRID_STEP}px`;
  grid.style.backgroundPosition = `${EXPORT_PADDING - bounds.x}px ${EXPORT_PADDING - bounds.y}px`;
  wrapper.appendChild(grid);

  const clone = content.cloneNode(true) as HTMLElement;
  clone.style.transform = `translate3d(${EXPORT_PADDING - bounds.x}px, ${EXPORT_PADDING - bounds.y}px, 0)`;
  clone.style.transformOrigin = "0 0";
  clone.style.width = "0";
  clone.style.height = "0";
  clone
    .querySelectorAll("[data-export-ignore]")
    .forEach((node) => node.remove());
  wrapper.appendChild(clone);

  const style = document.createElementNS(XHTML_NS, "style");
  style.textContent = pageCss();
  wrapper.insertBefore(style, wrapper.firstChild);

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  const foreign = document.createElementNS(SVG_NS, "foreignObject");
  foreign.setAttribute("x", "0");
  foreign.setAttribute("y", "0");
  foreign.setAttribute("width", String(width));
  foreign.setAttribute("height", String(height));
  foreign.appendChild(wrapper);
  svg.appendChild(foreign);

  const markup = new XMLSerializer().serializeToString(svg);
  const url = URL.createObjectURL(
    new Blob([markup], { type: "image/svg+xml;charset=utf-8" }),
  );
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Falha ao rasterizar o canvas"));
      image.src = url;
    });

    const canvas = document.createElement("canvas");
    canvas.width = width * EXPORT_SCALE;
    canvas.height = height * EXPORT_SCALE;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(EXPORT_SCALE, EXPORT_SCALE);
    ctx.drawImage(image, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((value) => resolve(value), "image/png"),
    );
    if (!blob) return;
    downloadBlob(blob, `${options.name ?? "canvas"}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}
