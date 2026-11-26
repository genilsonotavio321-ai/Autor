import { createId } from "@/shared/lib/id";
import { getDatabase } from "@/infra/db";
import type { CanonRule as CanonRuleRow, EngineFinding } from "@/shared/types/database";

import type {
  CanonRule,
  Finding,
  FindingType,
  Language,
} from "../domain/types";

export interface EngineTelemetryEvent {
  kind: "accepted" | "dismissed";
  projectId: string;
  chapterId: string;
  key: string;
  at: string;
}

const TELEMETRY_KEY = "engineTelemetry";
const TELEMETRY_LIMIT = 500;

function toRow(finding: Finding): EngineFinding {
  return {
    id: finding.id,
    projectId: finding.projectId,
    chapterId: finding.chapterId,
    type: finding.type,
    severity: finding.severity,
    from: finding.from,
    to: finding.to,
    message: finding.message,
    suppressedAt: finding.suppressedAt,
    createdAt: finding.createdAt,
  };
}

function fromRow(row: EngineFinding, language: Language): Finding {
  return {
    id: row.id,
    projectId: row.projectId,
    chapterId: row.chapterId,
    type: row.type as FindingType,
    severity: row.severity as Finding["severity"],
    from: row.from,
    to: row.to,
    message: row.message,
    language,
    suppressedAt: row.suppressedAt,
    createdAt: row.createdAt,
  };
}

function fromRule(row: CanonRuleRow): CanonRule {
  return {
    id: row.id,
    projectId: row.projectId,
    scope: row.scope,
    key: row.key,
    value: row.value,
    chapterId: row.chapterId,
    createdAt: row.createdAt,
  };
}

export const engineFindingRepository = {
  /** Replaces the active findings of one chapter; suppressions survive. */
  async replaceChapterFindings(
    projectId: string,
    chapterId: string,
    findings: Finding[],
  ): Promise<void> {
    const db = getDatabase();
    await db.transaction("rw", [db.engineFindings], async () => {
      const existing = await db.engineFindings
        .where("[projectId+chapterId]")
        .equals([projectId, chapterId])
        .toArray();
      const suppressed = new Map(
        existing
          .filter((row) => row.suppressedAt)
          .map((row) => [row.id, row.suppressedAt]),
      );
      for (const row of existing) {
        if (!row.suppressedAt) await db.engineFindings.delete(row.id);
      }
      await db.engineFindings.bulkPut(
        findings.map((finding) =>
          toRow({ ...finding, suppressedAt: suppressed.get(finding.id) }),
        ),
      );
    });
  },

  async clearChapter(projectId: string, chapterId: string): Promise<void> {
    const db = getDatabase();
    const rows = await db.engineFindings
      .where("[projectId+chapterId]")
      .equals([projectId, chapterId])
      .toArray();
    await db.engineFindings.bulkDelete(rows.filter((row) => !row.suppressedAt).map((row) => row.id));
  },

  async listByChapter(
    projectId: string,
    chapterId: string,
    language: Language,
  ): Promise<Finding[]> {
    const db = getDatabase();
    const rows = await db.engineFindings
      .where("[projectId+chapterId]")
      .equals([projectId, chapterId])
      .toArray();
    return rows.map((row) => fromRow(row, language));
  },

  async listByProject(projectId: string, language: Language): Promise<Finding[]> {
    const db = getDatabase();
    const rows = await db.engineFindings.where("projectId").equals(projectId).toArray();
    return rows.map((row) => fromRow(row, language));
  },

  /** "Ignorar aqui": local rule keyed by chapter + position and a suppression. */
  async ignoreHere(finding: Finding): Promise<void> {
    const db = getDatabase();
    const rule: CanonRuleRow = {
      id: createId(),
      projectId: finding.projectId,
      scope: "chapter",
      key: "ignore-here",
      value: `${finding.type}:${finding.from}`,
      chapterId: finding.chapterId,
      createdAt: new Date().toISOString(),
    };
    await db.transaction("rw", [db.canonRules, db.engineFindings], async () => {
      await db.canonRules.add(rule);
      const rows = await db.engineFindings
        .where("[projectId+chapterId]")
        .equals([finding.projectId, finding.chapterId])
        .toArray();
      for (const row of rows) {
        if (row.type === finding.type && row.from === finding.from && !row.suppressedAt) {
          await db.engineFindings.update(row.id, {
            suppressedAt: new Date().toISOString(),
          });
        }
      }
    });
  },

  async listCanonRules(projectId: string): Promise<CanonRule[]> {
    const db = getDatabase();
    const rows = await db.canonRules.where("projectId").equals(projectId).toArray();
    return rows.map(fromRule);
  },

  async addCanonRule(rule: Omit<CanonRule, "id" | "createdAt">): Promise<void> {
    const db = getDatabase();
    await db.canonRules.add({
      ...rule,
      id: createId(),
      createdAt: new Date().toISOString(),
    });
  },

  /** Local accept/dismiss telemetry, used to calibrate ghost ranking later. */
  async log(event: EngineTelemetryEvent): Promise<void> {
    const db = getDatabase();
    const row = await db.settings.get(TELEMETRY_KEY);
    let events: EngineTelemetryEvent[] = [];
    if (Array.isArray(row?.value)) {
      events = (row.value as unknown[]).filter(
        (item): item is EngineTelemetryEvent =>
          item !== null &&
          typeof item === "object" &&
          typeof (item as EngineTelemetryEvent).kind === "string",
      );
    }
    events = [...events, event].slice(-TELEMETRY_LIMIT);
    await db.settings.put({ key: TELEMETRY_KEY, value: events as never });
  },
};
