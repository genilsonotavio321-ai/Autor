import { FINDING_TYPE_LABELS, type ChapterText, type Finding, type Language } from "./types";

export interface EngineReport {
  projectId: string;
  generatedAt: string;
  total: number;
  bySeverity: Record<string, number>;
  byType: Record<string, number>;
  markdown: string;
}

function chapterTitle(chapters: ChapterText[], chapterId: string): string {
  return chapters.find((chapter) => chapter.chapterId === chapterId)?.title ?? chapterId;
}

/** One-click, project-wide report. Pure: takes findings from the repository. */
export function collectReport(
  findings: Finding[],
  chapters: ChapterText[],
  language: Language,
): EngineReport {
  const visible = findings.filter((finding) => !finding.suppressedAt);
  const bySeverity: Record<string, number> = {};
  const byType: Record<string, number> = {};
  const byChapter = new Map<string, Finding[]>();

  for (const finding of visible) {
    bySeverity[finding.severity] = (bySeverity[finding.severity] ?? 0) + 1;
    byType[finding.type] = (byType[finding.type] ?? 0) + 1;
    const list = byChapter.get(finding.chapterId) ?? [];
    list.push(finding);
    byChapter.set(finding.chapterId, list);
  }

  const lines = [
    language === "en" ? "# Writing engine report" : "# Relatório do motor",
    "",
    `${visible.length} ${language === "en" ? "findings" : "achados"}.`,
    "",
  ];
  const ordered = [...byChapter.entries()].sort((a, b) => {
    const orderA = chapters.find((chapter) => chapter.chapterId === a[0])?.order ?? 0;
    const orderB = chapters.find((chapter) => chapter.chapterId === b[0])?.order ?? 0;
    return orderA - orderB;
  });
  for (const [chapterId, items] of ordered) {
    lines.push(`## ${chapterTitle(chapters, chapterId)}`);
    for (const finding of items.slice().sort((a, b) => a.from - b.from)) {
      lines.push(
        `- [${finding.severity}] ${FINDING_TYPE_LABELS[finding.type]}: ${finding.message} (pos ${finding.from})`,
      );
    }
    lines.push("");
  }

  return {
    projectId: findings[0]?.projectId ?? "",
    generatedAt: new Date().toISOString(),
    total: visible.length,
    bySeverity,
    byType,
    markdown: lines.join("\n").trimEnd(),
  };
}
