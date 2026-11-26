"use client";

import { EyeOff } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { FINDING_TYPE_LABELS, type Finding } from "../domain/types";

/**
 * Painel dos achados do motor. Vive fixo à esquerda da página, fora da barra
 * de formatação: a barra continua compacta e as mensagens não são cortadas.
 * Ocultar desliza o painel para fora da borda esquerda; o botão de restauração
 * na página desliza de volta.
 */
export function EngineSidebarSection({
  findings,
  hidden,
  onHiddenChange,
  onGoTo,
  onIgnore,
}: {
  findings: Finding[];
  hidden: boolean;
  onHiddenChange: (hidden: boolean) => void;
  onGoTo: (finding: Finding) => void;
  onIgnore: (finding: Finding) => void;
}) {
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  if (findings.length === 0) return null;

  const offscreen = hidden || !entered;

  return (
    <section
      data-slot="engine-sidebar-section"
      aria-label="Achados do motor"
      aria-hidden={hidden}
      className={cn(
        "fixed top-1/2 left-1 z-30 flex max-h-[min(75vh,34rem)] w-[min(22rem,calc(100vw-5rem))] flex-col overflow-hidden rounded-xl border border-border/70 bg-background/95 p-2 text-left shadow-xl backdrop-blur-xl md:left-3",
        hidden && "pointer-events-none",
      )}
      style={{
        translate: offscreen ? "calc(-100% - 1.5rem) -50%" : "0 -50%",
        opacity: offscreen ? 0 : 1,
        visibility: hidden ? "hidden" : "visible",
        transitionProperty: "translate, opacity, visibility",
        transitionDuration: "300ms",
        transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
        // A visibilidade só cai depois do slide-out; na volta aparece junto.
        transitionDelay: hidden ? "0ms, 0ms, 300ms" : "0ms, 0ms, 0ms",
      }}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 px-1 pb-1.5">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Motor · {findings.length}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-mr-0.5 size-9 shrink-0 rounded-full"
          aria-label="Ocultar achados do motor"
          tabIndex={hidden ? -1 : undefined}
          onClick={() => onHiddenChange(true)}
        >
          <EyeOff aria-hidden className="size-4" />
        </Button>
      </div>
      <ul className="min-h-0 space-y-2 overflow-y-auto pr-0.5">
        {findings.map((finding) => (
          <li
            key={finding.id}
            data-finding-id={finding.id}
            className="rounded-lg border border-border/60 bg-background/60 p-2"
          >
            <button
              type="button"
              onClick={() => onGoTo(finding)}
              tabIndex={hidden ? -1 : undefined}
              className="block w-full text-left"
            >
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    finding.severity === "error"
                      ? "bg-destructive"
                      : finding.severity === "warning"
                        ? "bg-amber-500"
                        : "bg-sky-500",
                  )}
                />
                <span
                  className={cn(
                    "text-sm leading-snug font-semibold",
                    finding.severity === "error"
                      ? "text-destructive"
                      : finding.severity === "warning"
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-foreground",
                  )}
                >
                  {FINDING_TYPE_LABELS[finding.type]}
                </span>
              </span>
              <span className="mt-1 block text-sm leading-relaxed text-foreground/85 break-words whitespace-normal">
                {finding.message}
              </span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-1 min-h-8 w-full justify-start px-1 text-xs"
              tabIndex={hidden ? -1 : undefined}
              onClick={() => onIgnore(finding)}
            >
              Ignorar aqui
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
