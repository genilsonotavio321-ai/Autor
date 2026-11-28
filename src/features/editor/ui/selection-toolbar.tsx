"use client";

import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Heading,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  PenLine,
  Quote,
} from "lucide-react";
import type { CSSProperties } from "react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  keyboardInsetOf,
  selectionToolbarPosition,
  type ToolbarRect,
} from "@/features/editor/domain/selection-toolbar-position";
import { isTouchDevice } from "@/features/mentions/domain/mention-click";

/** Valores aceitos pelo `@tiptap/extension-text-align`. */
type TextAlignValue = "left" | "center" | "right" | "justify";

const ALIGNMENT_ORDER: readonly TextAlignValue[] = [
  "left",
  "center",
  "right",
  "justify",
];

const ALIGNMENT_LABELS: Record<TextAlignValue, string> = {
  left: "esquerda",
  center: "centro",
  right: "direita",
  justify: "justificado",
};

/** Próximo alinhamento do ciclo (esquerda → centro → direita → justificado). */
export function nextAlignment(current: TextAlignValue): TextAlignValue {
  const index = ALIGNMENT_ORDER.indexOf(current);
  return ALIGNMENT_ORDER[(index + 1) % ALIGNMENT_ORDER.length] ?? "left";
}

/**
 * Barra flutuante da seleção. No desktop ela aparece logo acima do texto
 * escolhido; no toque ela fica fixa na faixa acima do teclado, deixando a
 * faixa imediatamente superior ao menu nativo de copiar/colar do sistema.
 */
export function SelectionToolbar({ editor }: { editor: Editor }) {
  const [escaped, setEscaped] = useState(false);
  const [touch] = useState(() => isTouchDevice());
  const [viewport, setViewport] = useState({
    width: 0,
    height: 0,
    keyboardInset: 0,
  });
  const [toolbarSize, setToolbarSize] = useState({ width: 264, height: 44 });
  const [geometryTick, setGeometryTick] = useState(0);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const savedSelectionRef = useRef<{ from: number; to: number } | null>(null);

  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      empty: current.state.selection.empty,
      from: current.state.selection.from,
      to: current.state.selection.to,
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      grifar: current.isActive("grifar"),
      heading1: current.isActive("heading", { level: 1 }),
      heading2: current.isActive("heading", { level: 2 }),
      heading3: current.isActive("heading", { level: 3 }),
      bulletList: current.isActive("bulletList"),
      orderedList: current.isActive("orderedList"),
      blockquote: current.isActive("blockquote"),
      textAlign:
        (current.getAttributes("paragraph").textAlign as
          | TextAlignValue
          | undefined) ??
        (current.getAttributes("heading").textAlign as
          | TextAlignValue
          | undefined) ??
        "left",
    }),
  });

  useEffect(() => {
    const measure = () => {
      const visual = window.visualViewport;
      setViewport({
        width: visual?.width ?? window.innerWidth,
        height: window.innerHeight,
        keyboardInset: visual
          ? keyboardInsetOf({
              innerHeight: window.innerHeight,
              viewportHeight: visual.height,
              viewportOffsetTop: visual.offsetTop,
            })
          : 0,
      });
    };
    measure();
    const visual = window.visualViewport;
    window.addEventListener("resize", measure);
    visual?.addEventListener("resize", measure);
    visual?.addEventListener("scroll", measure);
    return () => {
      window.removeEventListener("resize", measure);
      visual?.removeEventListener("resize", measure);
      visual?.removeEventListener("scroll", measure);
    };
  }, []);

  // O scroll do próprio editor muda coordsAtPos sem mudar a seleção.
  useEffect(() => {
    const refresh = () => setGeometryTick((value) => value + 1);
    window.addEventListener("scroll", refresh, true);
    window.addEventListener("resize", refresh);
    return () => {
      window.removeEventListener("scroll", refresh, true);
      window.removeEventListener("resize", refresh);
    };
  }, []);

  useEffect(() => {
    const node = toolbarRef.current;
    if (!node) return;
    const measure = () =>
      setToolbarSize({ width: node.offsetWidth, height: node.offsetHeight });
    measure();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const selectionRect = useMemo<ToolbarRect | null>(() => {
    if (state.empty) return null;
    void geometryTick;
    try {
      const from = editor.view.coordsAtPos(state.from);
      const to = editor.view.coordsAtPos(state.to);
      const top = Math.min(from.top, to.top);
      const bottom = Math.max(from.bottom, to.bottom);
      return {
        top,
        bottom,
        left: Math.min(from.left, to.left),
        right: Math.max(from.right, to.right),
        width: Math.abs(from.right - from.left),
        height: Math.max(bottom - top, from.bottom - from.top),
      };
    } catch {
      return null;
    }
  }, [editor, geometryTick, state.empty, state.from, state.to]);

  const position = useMemo(
    () =>
      viewport.width === 0
        ? null
        : selectionToolbarPosition({
            selection: selectionRect,
            toolbarWidth: toolbarSize.width,
            toolbarHeight: toolbarSize.height,
            viewportWidth: viewport.width,
            viewportHeight: viewport.height,
            touch,
            keyboardInset: viewport.keyboardInset,
          }),
    [selectionRect, toolbarSize, touch, viewport],
  );

  const visible = !state.empty && !escaped && position !== null;

  // Uma nova seleção volta a mostrar a barra depois de um Esc.
  useEffect(() => setEscaped(false), [state.from, state.to]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setEscaped(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visible]);

  function rememberSelection() {
    const { from, to } = editor.state.selection;
    savedSelectionRef.current = { from, to };
  }

  function restoreSelection() {
    const saved = savedSelectionRef.current;
    if (!saved) return;
    const max = editor.state.doc.content.size;
    editor.commands.setTextSelection({
      from: Math.min(saved.from, max),
      to: Math.min(saved.to, max),
    });
  }

  /** Evita perder o intervalo ao tocar num botão da própria barra. */
  function run(action: () => void) {
    if (touch) restoreSelection();
    action();
  }

  const style: CSSProperties | undefined =
    position === null
      ? undefined
      : position.mode === "above-keyboard"
        ? {
            left: position.left,
            right: "auto",
            top: "auto",
            bottom: `calc(${position.bottom}px + env(safe-area-inset-bottom))`,
          }
        : {
            left: position.left,
            right: "auto",
            top: position.top,
            bottom: "auto",
          };

  function action(
    label: string,
    active: boolean,
    onClick: () => void,
    icon: React.ReactNode,
    title = label,
  ) {
    return (
      <Button
        type="button"
        variant={active ? "secondary" : "ghost"}
        size="icon"
        className="size-8 shrink-0 rounded-full"
        aria-label={label}
        aria-pressed={active}
        title={title}
        onMouseDown={(event) => {
          if (!touch) event.preventDefault();
        }}
        onTouchStart={rememberSelection}
        onClick={() => run(onClick)}
      >
        {icon}
      </Button>
    );
  }

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      data-slot="editor-selection-toolbar"
      data-toolbar-mode={visible ? position?.mode : "hidden"}
      data-keyboard-inset={touch ? viewport.keyboardInset : 0}
      aria-label="Formatação da seleção"
      aria-hidden={!visible}
      style={style}
      className={cn(
        "fixed z-50 flex max-w-[calc(100vw-1rem)] items-center gap-0.5 rounded-full border border-border/70 bg-background/90 p-1 shadow-lg backdrop-blur-xl",
        visible
          ? "visible scale-100 opacity-100 [transition:opacity_140ms_linear,scale_140ms_ease-out]"
          : "pointer-events-none invisible scale-95 opacity-0 [transition:opacity_140ms_linear,scale_140ms_ease-out,visibility_0s_140ms]",
      )}
    >
      {action("Negrito", state.bold, () => editor.chain().focus().toggleBold().run(), <Bold aria-hidden className="size-4" />)}
      {action("Itálico", state.italic, () => editor.chain().focus().toggleItalic().run(), <Italic aria-hidden className="size-4" />)}
      {action("Grifar seleção", state.grifar, () => {
        if (editor.isActive("grifar")) {
          editor.chain().focus().unsetMark("grifar").run();
        } else {
          editor.chain().focus().setMark("grifar").run();
        }
      }, <PenLine aria-hidden className="size-4" />)}
      <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-border/70" />
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 rounded-full"
            aria-label="Título"
            onMouseDown={(event) => {
              if (!touch) event.preventDefault();
            }}
            onTouchStart={rememberSelection}
          >
            {state.heading1 ? (
              <Heading1 aria-hidden className="size-4" />
            ) : state.heading2 ? (
              <Heading2 aria-hidden className="size-4" />
            ) : state.heading3 ? (
              <Heading3 aria-hidden className="size-4" />
            ) : (
              <Heading aria-hidden className="size-4" />
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="center" className="w-36">
          <DropdownMenuItem
            onSelect={() =>
              run(() => editor.chain().focus().toggleHeading({ level: 1 }).run())
            }
          >
            Título 1
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              run(() => editor.chain().focus().toggleHeading({ level: 2 }).run())
            }
          >
            Título 2
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              run(() => editor.chain().focus().toggleHeading({ level: 3 }).run())
            }
          >
            Título 3
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {action("Citação", state.blockquote, () => editor.chain().focus().toggleBlockquote().run(), <Quote aria-hidden className="size-4" />)}
      {action("Lista com marcadores", state.bulletList, () => editor.chain().focus().toggleBulletList().run(), <List aria-hidden className="size-4" />)}
      {action("Lista numerada", state.orderedList, () => editor.chain().focus().toggleOrderedList().run(), <ListOrdered aria-hidden className="size-4" />)}
      <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-border/70" />
      {action(
        "Alinhamento",
        state.textAlign !== "left",
        () =>
          editor
            .chain()
            .focus()
            .setTextAlign(nextAlignment(state.textAlign))
            .run(),
        state.textAlign === "center" ? (
          <AlignCenter aria-hidden className="size-4" />
        ) : state.textAlign === "right" ? (
          <AlignRight aria-hidden className="size-4" />
        ) : state.textAlign === "justify" ? (
          <AlignJustify aria-hidden className="size-4" />
        ) : (
          <AlignLeft aria-hidden className="size-4" />
        ),
        `Alinhamento: ${ALIGNMENT_LABELS[state.textAlign]} (clique para alternar)`,
      )}
    </div>
  );
}
