import { collectReport as buildReport, type EngineReport } from "../domain/report";
import type { ChapterText, Language } from "../domain/types";
import { engineFindingRepository } from "../infra/dexie-finding-repository";

/** Relatório de projeto em um clique, lendo os achados persistidos. */
export async function collectProjectReport(
  projectId: string,
  chapters: ChapterText[],
  language: Language,
): Promise<EngineReport> {
  const findings = await engineFindingRepository.listByProject(projectId, language);
  return buildReport(findings, chapters, language);
}
