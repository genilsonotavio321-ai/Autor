import { characterRepository } from "@/features/characters/infra/dexie-character-repository";
import { chapterRepository } from "@/features/projects/infra/dexie-chapter-repository";
import { projectRepository } from "@/features/projects/infra/dexie-project-repository";
import { plotBeatRepository } from "@/features/plot/infra/dexie-plot-beat-repository";
import { sceneRepository } from "@/features/plot/infra/dexie-scene-repository";
import { timelineEventRepository } from "@/features/plot/infra/dexie-timeline-event-repository";
import { locationRepository } from "@/features/world/infra/dexie-location-repository";
import { loreEntryRepository } from "@/features/world/infra/dexie-lore-entry-repository";
import { ensureDbReady } from "@/infra/db/ready";
import { extractDocText } from "@/shared/lib/text";
import type { Chapter, Json } from "@/shared/types/database";

import { detectLanguage } from "../domain/language";
import type {
  CanonRule,
  ChapterText,
  ContextSnapshot,
  Language,
} from "../domain/types";
import { engineFindingRepository } from "../infra/dexie-finding-repository";

/** F2: override por capítulo, gravado no projeto como `engineLanguage:<id>`. */
export function languageOverrideOf(
  settings: Record<string, Json>,
  chapterId: string,
): string | undefined {
  const value = settings[`engineLanguage:${chapterId}`];
  return typeof value === "string" ? value : undefined;
}

/** Texto puro de um capítulo — o mesmo usado pelo índice e pelo phrase bank. */
export function chapterTextOf(
  chapter: Chapter,
  language: Language,
): ChapterText {
  return {
    chapterId: chapter.id,
    order: chapter.order,
    title: chapter.title,
    text: extractDocText(chapter.content),
    language,
    content: chapter.content,
  };
}

/**
 * Manuscrito inteiro + planejamento (decisão 6). Chamado ao trocar de projeto;
 * o caminho quente reusa este snapshot e só atualiza o capítulo ativo.
 */
export async function buildContextSnapshot(
  projectId: string,
  chapterId: string,
): Promise<ContextSnapshot | null> {
  await ensureDbReady();
  const project = await projectRepository.getById(projectId);
  if (!project || project.deletedAt) return null;

  const [chapters, characters, locations, loreEntries, scenes, plotBeats, timelineEvents, canonRules] =
    await Promise.all([
      chapterRepository.listByProject(projectId),
      characterRepository.listByProject(projectId),
      locationRepository.listByProject(projectId),
      loreEntryRepository.listByProject(projectId),
      sceneRepository.listByProject(projectId),
      plotBeatRepository.listByProject(projectId),
      timelineEventRepository.listByProject(projectId),
      engineFindingRepository.listCanonRules(projectId),
    ]);

  const manuscript = chapters.map((chapter) =>
    chapterTextOf(
      chapter,
      detectLanguage(
        extractDocText(chapter.content),
        languageOverrideOf(project.settings, chapter.id),
      ),
    ),
  );
  const active = manuscript.find((chapter) => chapter.chapterId === chapterId);

  return {
    projectId,
    chapterId,
    language: active?.language ?? "pt-BR",
    manuscript,
    characters,
    locations,
    loreEntries,
    scenes,
    plotBeats,
    timelineEvents,
    canonRules: canonRules as CanonRule[],
  };
}
