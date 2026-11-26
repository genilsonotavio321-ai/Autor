"use client";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useUiStore } from "@/shared/store/ui-store";

import { FINDING_TYPE_LABELS, type Finding } from "../domain/types";
import type { EngineReport } from "../domain/report";

export function MotorReviewTab({
  findings,
  report,
  onRefreshReport,
  onGoTo,
  onIgnore,
  language,
  languageOverride,
  onLanguageChange,
}: {
  findings: Finding[];
  report: EngineReport | null;
  onRefreshReport: () => void;
  onGoTo: (finding: Finding) => void;
  onIgnore: (finding: Finding) => void;
  language: "pt-BR" | "en";
  languageOverride?: "pt-BR" | "en";
  onLanguageChange?: (language?: "pt-BR" | "en") => void;
}) {
  const enabled = useUiStore((state) => state.engineEnabled);
  const findingsVisible = useUiStore((state) => state.engineFindingsVisible);
  const ghostEnabled = useUiStore((state) => state.ghostEnabled);
  const setEngineEnabled = useUiStore((state) => state.setEngineEnabled);
  const setEngineFindingsVisible = useUiStore(
    (state) => state.setEngineFindingsVisible,
  );
  const setGhostEnabled = useUiStore((state) => state.setGhostEnabled);

  return (
    <section className="space-y-3" aria-label="Motor">
      <div className="grid gap-1.5 rounded-md border p-2 text-xs">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEngineEnabled(event.target.checked)}
          />
          Motor ativo
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={findingsVisible}
            onChange={(event) =>
              setEngineFindingsVisible(event.target.checked)
            }
          />
          Sublinhar achados
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={ghostEnabled}
            onChange={(event) => setGhostEnabled(event.target.checked)}
          />
          Ghost de escrita
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Idioma</span>
          <Select
            value={languageOverride ?? "auto"}
            onValueChange={(value) =>
              onLanguageChange?.(
                value === "auto" ? undefined : (value as "pt-BR" | "en"),
              )
            }
          >
            <SelectTrigger className="h-7 w-auto" aria-label="Idioma do motor">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Detectar ({language})</SelectItem>
              <SelectItem value="pt-BR">Português</SelectItem>
              <SelectItem value="en">English</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          {findings.length === 0
            ? "Nenhum achado neste capítulo."
            : `${findings.length} ${findings.length === 1 ? "achado" : "achados"} neste capítulo.`}
        </p>
        <Button type="button" size="sm" onClick={onRefreshReport}>
          Gerar relatório
        </Button>
      </div>

      {findings.length > 0 && (
        <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-1 text-sm">
          {findings.map((finding) => (
            <li
              key={finding.id}
              data-finding-id={finding.id}
              className="flex flex-wrap items-center justify-between gap-1 rounded-md p-1.5"
            >
              <button
                type="button"
                onClick={() => onGoTo(finding)}
                className="min-w-0 flex-1 text-left"
                title={finding.message}
              >
                <span className="font-medium">
                  {FINDING_TYPE_LABELS[finding.type]}
                </span>
                <span className="text-muted-foreground ml-1.5 text-xs">
                  {finding.message}
                </span>
              </button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onIgnore(finding)}
              >
                Ignorar aqui
              </Button>
            </li>
          ))}
        </ul>
      )}

      {report && (
        <pre
          data-testid="engine-report"
          className="max-h-56 max-w-full overflow-auto rounded-md border bg-muted/40 p-2 text-[11px] whitespace-pre-wrap"
        >
          {report.markdown}
        </pre>
      )}
    </section>
  );
}
