"use client";

import type { Content } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import TextAlign from "@tiptap/extension-text-align";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Italic,
  TextQuote,
} from "lucide-react";
import { useMemo, useRef } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { GrifarMark } from "@/features/editor/domain/grifar-mark";
import { readImageAsDataUrl } from "@/features/editor/domain/image-file";
import type { Json } from "@/shared/types/database";

/**
 * Corpo rico do card: um único texto com formatação (títulos, alinhamento,
 * grifo, citação e imagem), no modelo do editor de capítulos. Grava `doc`
 * (JSON) + espelho de texto.
 *
 * A formatação não fica mais fixa no topo do card: aparece num balão preso à
 * seleção, como no Obsidian. O balão é portalado para o `body` com
 * `position: fixed` — o card vive dentro do layer do mundo, que a câmera do
 * canvas escala; posicionado por dentro, herdaria o `scale()` e erraria o alvo.
 */
export function CardDocEditor({
  content,
  onChange,
}: {
  content: Json | string;
  onChange: (doc: Json, plainText: string) => void;
}) {
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const editor = useEditor({
    immediatelyRender: false,
    // O card entra em edição pelo toque/click: o cursor já fica no texto.
    autofocus: "end",
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Placeholder.configure({ placeholder: "Desenvolva a ideia…" }),
      // allowBase64: o conteúdo persiste como dataURL no JSON do card —
      // sem isso o parser descarta a imagem ao recarregar.
      Image.configure({
        allowBase64: true,
        inline: false,
        HTMLAttributes: { class: "max-w-full rounded-lg" },
      }),
      GrifarMark,
    ],
    // shortcut: conteúdo lido só na montagem; reabrir a edição recria o editor.
    content: content as Content,
    onUpdate: ({ editor }) => {
      onChange(editor.getJSON() as Json, editor.getText());
    },
    editorProps: {
      attributes: {
        class: "max-w-none text-sm focus:outline-none",
      },
    },
  });

  const toolbar = useEditorState({
    editor,
    selector: ({ editor: current }) =>
      current
        ? {
            bold: current.isActive("bold"),
            italic: current.isActive("italic"),
            grifar: current.isActive("grifar"),
            blockquote: current.isActive("blockquote"),
            heading1: current.isActive("heading", { level: 1 }),
            heading2: current.isActive("heading", { level: 2 }),
            heading3: current.isActive("heading", { level: 3 }),
            textAlign:
              (current.getAttributes("paragraph").textAlign as
                | string
                | undefined) ??
              (current.getAttributes("heading").textAlign as
                | string
                | undefined) ??
              "left",
          }
        : null,
  });

  // A rolagem interna do card move a seleção sem gerar transação: o balão
  // precisa escutar esse container, não só a janela.
  const scrollTarget = useMemo(
    () =>
      editor
        ? (editor.view.dom.closest("[data-card-scroll]") as HTMLElement | null)
        : null,
    [editor],
  );

  const menuOptions = useMemo(
    () => ({
      strategy: "fixed" as const,
      placement: "bottom" as const,
      offset: 8,
      ...(scrollTarget ? { scrollTarget } : {}),
    }),
    [scrollTarget],
  );

  if (!editor) return null;

  // Arrow consts (não function declarations): o narrowing do `if (!editor)
  // return null` precisa alcançar o corpo dessas funções.
  const toggleGrifar = () => {
    // Padrão do editor de capítulos: toggleMark some com o mark que já está
    // no meio da seleção; set/unset explícito preserva o grifo.
    if (editor.isActive("grifar")) {
      editor.chain().focus().unsetMark("grifar").run();
    } else {
      editor.chain().focus().setMark("grifar").run();
    }
  };

  const insertImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      const src = await readImageAsDataUrl(file);
      // Com seleção ativa a imagem substituiria o texto: entra depois dela.
      const at = editor.state.selection.to;
      editor.chain().focus().setTextSelection(at).setImage({ src }).run();
    } catch {

    }
  };

  const toolButton = (
    label: string,
    active: boolean,
    onClick: () => void,
    icon: React.ReactNode,
  ) => (
    <Button
      type="button"
      variant={active ? "secondary" : "ghost"}
      size="icon"
      className="size-7"
      aria-label={label}
      aria-pressed={active}
      // Mantém a seleção: o mousedown do botão não pode colapsar o texto.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {icon}
    </Button>
  );

  return (
    <div className="grid gap-1">
      {/* .tiptap: wrapper igual ao do editor de capítulos — habilita os
          estilos globais (`.tiptap .ProseMirror .grifar`) neste editor. */}
      <EditorContent editor={editor} className="tiptap" />
      <BubbleMenu
        editor={editor}
        // Fora do layer escalado: coordenadas de tela valem no balão.
        appendTo={() => document.body}
        options={menuOptions}
        role="toolbar"
        aria-label="Formatação"
        className="z-50 flex flex-wrap items-center gap-0.5 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
      >
        {toolButton(
          "Negrito",
          toolbar?.bold ?? false,
          () => editor.chain().focus().toggleBold().run(),
          <Bold aria-hidden className="size-4" />,
        )}
        {toolButton(
          "Itálico",
          toolbar?.italic ?? false,
          () => editor.chain().focus().toggleItalic().run(),
          <Italic aria-hidden className="size-4" />,
        )}
        {toolButton(
          "Grifar seleção",
          toolbar?.grifar ?? false,
          toggleGrifar,
          <Highlighter aria-hidden className="size-4" />,
        )}
        <Separator orientation="vertical" className="mx-0.5 h-4" />
        {toolButton(
          "Título 1",
          toolbar?.heading1 ?? false,
          () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
          <Heading1 aria-hidden className="size-4" />,
        )}
        {toolButton(
          "Título 2",
          toolbar?.heading2 ?? false,
          () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
          <Heading2 aria-hidden className="size-4" />,
        )}
        {toolButton(
          "Título 3",
          toolbar?.heading3 ?? false,
          () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
          <Heading3 aria-hidden className="size-4" />,
        )}
        {toolButton(
          "Citação",
          toolbar?.blockquote ?? false,
          () => editor.chain().focus().toggleBlockquote().run(),
          <TextQuote aria-hidden className="size-4" />,
        )}
        <Separator orientation="vertical" className="mx-0.5 h-4" />
        {toolButton(
          "Alinhar à esquerda",
          (toolbar?.textAlign ?? "left") === "left",
          () => editor.chain().focus().setTextAlign("left").run(),
          <AlignLeft aria-hidden className="size-4" />,
        )}
        {toolButton(
          "Centralizar",
          toolbar?.textAlign === "center",
          () => editor.chain().focus().setTextAlign("center").run(),
          <AlignCenter aria-hidden className="size-4" />,
        )}
        {toolButton(
          "Alinhar à direita",
          toolbar?.textAlign === "right",
          () => editor.chain().focus().setTextAlign("right").run(),
          <AlignRight aria-hidden className="size-4" />,
        )}
        {toolButton(
          "Justificar",
          toolbar?.textAlign === "justify",
          () => editor.chain().focus().setTextAlign("justify").run(),
          <AlignJustify aria-hidden className="size-4" />,
        )}
        <Separator orientation="vertical" className="mx-0.5 h-4" />
        {toolButton(
          "Inserir imagem",
          false,
          () => imageInputRef.current?.click(),
          <ImagePlus aria-hidden className="size-4" />,
        )}
      </BubbleMenu>
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          void insertImage(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
    </div>
  );
}
