import { getDatabase } from "@/infra/db";
import type { Json } from "@/shared/types/database";

import type { Language } from "../domain/types";

/**
 * `engineLanguage:<chapterId>` vive em `project.settings`, o mesmo objeto que
 * o carregador de contexto consulta. Ausência = detecção automática com
 * fallback pt-BR; nada é gravado no documento do capítulo.
 */
export async function persistChapterLanguage(
  projectId: string,
  chapterId: string,
  language?: Language,
): Promise<void> {
  const db = getDatabase();
  const project = await db.projects.get(projectId);
  if (!project || project.deletedAt) return;

  const raw = project.settings;
  const settings: Record<string, Json> =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? { ...(raw as Record<string, Json>) }
      : {};
  const key = `engineLanguage:${chapterId}`;
  if (language) settings[key] = language;
  else delete settings[key];

  await db.projects.update(projectId, {
    settings,
    updatedAt: new Date().toISOString(),
  });
}
