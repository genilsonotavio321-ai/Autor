import type {
  Character,
  Json,
  LoreEntry,
  Location,
  PlotBeat,
  Scene,
  TimelineEvent,
} from "@/shared/types/database";

export type Language = "pt-BR" | "en";
export type Severity = "info" | "warning" | "error";

export type FindingType =
  | "gender-pronoun"
  | "pov-drift"
  | "tense-drift"
  | "timeline-order"
  | "item-before-introduction"
  | "beat-payoff-order"
  | "cadence"
  | "adverb-density"
  | "passive-voice"
  | "filter-verb"
  | "repeated-simile"
  | "cliche";

/** Offsets are relative to the plain text of one block, before doc mapping. */
export interface FindingDraft {
  type: FindingType;
  severity: Severity;
  start: number;
  end: number;
  message: string;
  ruleKey?: string;
}

export interface Finding {
  id: string;
  projectId: string;
  chapterId: string;
  type: FindingType;
  severity: Severity;
  /** ProseMirror positions in the live document. */
  from: number;
  to: number;
  message: string;
  language: Language;
  suppressedAt?: string;
  createdAt: string;
}

/** A ghost is a recombination of the author's own words, never generation. */
export interface Suggestion {
  id: string;
  key: string;
  text: string;
  start: number;
  end: number;
  count: number;
  sourceChapterId: string;
}

export interface CanonRule {
  id: string;
  projectId: string;
  scope: "project" | "chapter";
  key: string;
  value: string;
  chapterId?: string;
  createdAt: string;
}

export interface ChapterText {
  chapterId: string;
  order: number;
  title: string;
  text: string;
  language: Language;
  content?: Json;
}

export interface ContextSnapshot {
  projectId: string;
  chapterId: string;
  language: Language;
  manuscript: ChapterText[];
  characters: Character[];
  locations: Location[];
  loreEntries: LoreEntry[];
  scenes: Scene[];
  plotBeats: PlotBeat[];
  timelineEvents: TimelineEvent[];
  canonRules: CanonRule[];
}

/** Hard ceiling on a single scan. Above it the engine returns zero findings. */
export const MAX_SCAN_CHARACTERS = 200_000;

export const FINDING_TYPE_LABELS: Record<FindingType, string> = {
  "gender-pronoun": "Pronome e ficha",
  "pov-drift": "Ponto de vista",
  "tense-drift": "Tempo verbal",
  "timeline-order": "Ordem da linha do tempo",
  "item-before-introduction": "Objeto antes da introdução",
  "beat-payoff-order": "Preparação e pagamento",
  cadence: "Cadência",
  "adverb-density": "Densidade de advérbios",
  "passive-voice": "Voz passiva",
  "filter-verb": "Verbo de filtro",
  "repeated-simile": "Comparação repetida",
  cliche: "Clichê",
};
