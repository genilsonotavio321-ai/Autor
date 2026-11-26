import type { ContextSnapshot, FindingDraft, Language } from "./types";

interface Match {
  start: number;
  end: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findAll(pattern: RegExp, text: string): Match[] {
  const matches: Match[] = [];
  const expression = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  let match = expression.exec(text);
  while (match !== null) {
    matches.push({ start: match.index, end: match.index + match[0].length });
    if (match[0].length === 0) expression.lastIndex += 1;
    match = expression.exec(text);
  }
  return matches;
}

function ruleValue(snapshot: ContextSnapshot, key: string): string | undefined {
  const rules = snapshot.canonRules.filter((rule) => rule.key === key);
  return (
    rules.find((rule) => rule.scope === "chapter" && rule.chapterId === snapshot.chapterId)?.value ??
    rules.find((rule) => rule.scope === "project")?.value
  );
}

const PRONOUNS: Record<Language, { feminine: string[]; masculine: string[]; first: string[]; third: string[] }> = {
  "pt-BR": {
    feminine: ["ela", "elas", "sua", "seus"],
    masculine: ["ele", "eles", "seu", "seus"],
    first: ["eu", "me", "meu", "minha"],
    third: ["ele", "ela", "eles", "elas", "neles"],
  },
  en: {
    feminine: ["she", "her", "hers"],
    masculine: ["he", "him", "his"],
    first: ["\\bI\\b", "me", "my", "mine"],
    third: ["he", "she", "they", "him", "her"],
  },
};

function anyMatch(text: string, words: string[]): Match | undefined {
  for (const word of words) {
    const found = findAll(new RegExp(`\\b(?:${word})\\b`, "i"), text)[0];
    if (found) return found;
  }
  return undefined;
}

function countMatches(text: string, words: string[]): number {
  let total = 0;
  for (const word of words) total += findAll(new RegExp(`\\b(?:${word})\\b`, "i"), text).length;
  return total;
}

export function checkPronounGender(snapshot: ContextSnapshot, text: string): FindingDraft[] {
  const drafts: FindingDraft[] = [];
  const pronouns = PRONOUNS[snapshot.language];
  for (const character of snapshot.characters) {
    if (!character.gender || character.gender === "outro") continue;
    const expected = character.gender === "feminino" ? pronouns.feminine : pronouns.masculine;
    const wrong = character.gender === "feminino" ? pronouns.masculine : pronouns.feminine;
    const namePattern = new RegExp(`\\b${escapeRegExp(character.name)}\\b`, "i");
    for (const occurrence of findAll(namePattern, text)) {
      const window = text.slice(occurrence.end, Math.min(text.length, occurrence.end + 140));
      const mismatch = anyMatch(window, wrong);
      const right = anyMatch(window, expected);
      if (!mismatch || (right && right.start < mismatch.start)) continue;
      drafts.push({
        type: "gender-pronoun",
        severity: "warning",
        start: occurrence.start,
        end: occurrence.end,
        ruleKey: `gender:${character.id}`,
        message: snapshot.language === "en"
          ? `${character.name} is in a ${character.gender === "feminino" ? "female" : "male"} sheet but the following pronoun disagrees.`
          : `${character.name} tem ficha ${character.gender} mas o pronome logo depois discorda.`,
      });
      break;
    }
  }
  return drafts;
}

export function checkPovDrift(snapshot: ContextSnapshot, text: string): FindingDraft[] {
  const pronouns = PRONOUNS[snapshot.language];
  const rule = ruleValue(snapshot, "pov");
  let expected: "first" | "third";
  if (rule === "first" || rule === "third") {
    expected = rule;
  } else {
    const first = countMatches(text, pronouns.first);
    const third = countMatches(text, pronouns.third);
    if (first === 0 || third === 0) return [];
    expected = first > third ? "first" : "third";
  }
  const contrary = expected === "first" ? pronouns.third : pronouns.first;
  return findAll(
    new RegExp(`\\b(?:${contrary.join("|")})\\b`, snapshot.language === "en" ? "" : "i"),
    text,
  ).map((match) => ({
    type: "pov-drift" as const,
    severity: "warning" as const,
    start: match.start,
    end: match.end,
    ruleKey: `pov:${expected}`,
    message: snapshot.language === "en"
      ? `Point of view drifts to ${expected === "first" ? "third" : "first"} person here.`
      : `O ponto de vista escapa para a ${expected === "first" ? "terceira" : "primeira"} pessoa aqui.`,
  }));
}

const TENSE_MARKERS: Record<Language, { past: string[]; present: string[] }> = {
  "pt-BR": {
    past: ["foi", "era", "eram", "chegou", "disse", "viu", "fez", "estava", "havia", "tinha"],
    present: ["é", "são", "está", "estão", "chega", "diz", "vê", "faz", "há", "tem"],
  },
  en: {
    past: ["was", "were", "had", "did", "said", "came", "walked", "looked"],
    present: ["is", "are", "has", "does", "says", "comes", "walks", "looks"],
  },
};

export function checkTenseDrift(snapshot: ContextSnapshot, text: string): FindingDraft[] {
  const markers = TENSE_MARKERS[snapshot.language];
  const rule = ruleValue(snapshot, "tense");
  let expected: "past" | "present";
  if (rule === "past" || rule === "present") {
    expected = rule;
  } else {
    const past = countMatches(text, markers.past);
    const present = countMatches(text, markers.present);
    if (past === 0 || present === 0) return [];
    expected = past > present ? "past" : "present";
  }
  const opposed = expected === "past" ? markers.present : markers.past;
  return findAll(new RegExp(`\\b(?:${opposed.join("|")})\\b`, "i"), text).map((match) => ({
    type: "tense-drift" as const,
    severity: "warning" as const,
    start: match.start,
    end: match.end,
    ruleKey: `tense:${expected}`,
    message: snapshot.language === "en"
      ? `Verb tense drifts from ${expected} here.`
      : `O tempo verbal escapa do ${expected === "past" ? "pretérito" : "presente"} aqui.`,
  }));
}

function dateKey(value: string): string | undefined {
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (full) return `${full[1]!}-${full[2]!}-${full[3]!}`;
  const month = /^(\d{4})-(\d{2})$/.exec(value);
  if (month) return `${month[1]!}-${month[2]!}-01`;
  const year = /^(\d{4})$/.exec(value);
  if (year) return `${year[1]!}-01-01`;
  const brazilian = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (brazilian) return `${brazilian[3]!}-${brazilian[2]!.padStart(2, "0")}-${brazilian[1]!.padStart(2, "0")}`;
  return undefined;
}

function chapterOrderOf(snapshot: ContextSnapshot, chapterId: string | undefined): number | undefined {
  if (!chapterId) return undefined;
  return snapshot.manuscript.find((chapter) => chapter.chapterId === chapterId)?.order;
}

export function checkTimelineOrder(snapshot: ContextSnapshot, text: string): FindingDraft[] {
  const currentOrder = chapterOrderOf(snapshot, snapshot.chapterId);
  if (currentOrder === undefined) return [];

  const chapterByScene = new Map(snapshot.scenes.map((scene) => [scene.id, scene.chapterId]));
  const previousDates: string[] = [];
  const currentDates: string[] = [];
  for (const event of snapshot.timelineEvents) {
    const chapterId = event.linkedChapterId ??
      (event.linkedSceneId ? chapterByScene.get(event.linkedSceneId) : undefined);
    const order = chapterOrderOf(snapshot, chapterId);
    const key = dateKey(event.date);
    if (!key) continue;
    if (order !== undefined && order < currentOrder) previousDates.push(key);
    if (order === currentOrder) currentDates.push(key);
  }
  if (previousDates.length === 0 && currentDates.length === 0) return [];

  const drafts: FindingDraft[] = [];
  const floor = previousDates.length > 0 ? previousDates.slice().sort()[0] : undefined;
  const ceiling = currentDates.length > 0 ? currentDates.slice().sort().at(-1) : undefined;
  const pattern = /\b(?:\d{4}(?:-\d{2}(?:-\d{2})?)?|\d{1,2}\/\d{1,2}\/\d{4})\b/g;
  for (const match of findAll(pattern, text)) {
    const key = dateKey(text.slice(match.start, match.end));
    if (!key) continue;
    if (floor && key < floor) {
      drafts.push({
        type: "timeline-order",
        severity: "error",
        start: match.start,
        end: match.end,
        message: `Esta data vem antes do evento registrado em ${floor}.`,
      });
    } else if (ceiling && key > ceiling) {
      drafts.push({
        type: "timeline-order",
        severity: "warning",
        start: match.start,
        end: match.end,
        message: `Esta data vem depois do último evento registrado neste capítulo (${ceiling}).`,
      });
    }
  }
  if (floor && ceiling && ceiling < floor && drafts.length === 0) {
    drafts.push({
      type: "timeline-order",
      severity: "error",
      start: 0,
      end: Math.min(1, text.length),
      message: `Os eventos deste capítulo (${ceiling}) vêm antes dos eventos anteriores (${floor}).`,
    });
  }
  return drafts;
}

export function checkItemIntroduction(snapshot: ContextSnapshot, text: string): FindingDraft[] {
  const currentOrder = chapterOrderOf(snapshot, snapshot.chapterId);
  if (currentOrder === undefined) return [];
  const chapterByScene = new Map(snapshot.scenes.map((scene) => [scene.id, scene.chapterId]));
  const drafts: FindingDraft[] = [];

  for (const entry of snapshot.loreEntries.filter((item) => item.isTrackableItem)) {
    let introductionOrder: number | undefined;
    for (const event of snapshot.timelineEvents) {
      const introduces = (event.stateChanges ?? []).some(
        (change) => change.kind === "item" &&
          change.itemId === entry.id &&
          (change.action === "acquire" || change.action === "use"),
      );
      if (!introduces) continue;
      const chapterId = event.linkedChapterId ??
        (event.linkedSceneId ? chapterByScene.get(event.linkedSceneId) : undefined);
      const order = chapterOrderOf(snapshot, chapterId);
      if (order !== undefined && (introductionOrder === undefined || order < introductionOrder)) {
        introductionOrder = order;
      }
    }
    if (introductionOrder === undefined || currentOrder >= introductionOrder) continue;
    const match = findAll(new RegExp(`\\b${escapeRegExp(entry.title)}\\b`, "i"), text)[0];
    if (!match) continue;
    drafts.push({
      type: "item-before-introduction",
      severity: "warning",
      start: match.start,
      end: match.end,
      ruleKey: `item:${entry.id}`,
      message: `${entry.title} aparece antes da primeira posse registrada (capítulo ${introductionOrder}).`,
    });
  }
  return drafts;
}

const PREPARATION = /prepara|preparaç|setup|plantio|semente/i;
const PAYOFF = /pagamento|pagou|resolve|clímax|payoff|revela/i;

export function checkBeatPayoffOrder(snapshot: ContextSnapshot): FindingDraft[] {
  // A ponte estrutura→capítulo é a cena; beats sem cena usam a ordem do
  // planejamento (ou o vínculo legado) como fallback determinístico.
  const orderForBeat = (beat: ContextSnapshot["plotBeats"][number]): number | undefined => {
    const scene = snapshot.scenes.find((item) => item.beatId === beat.id);
    return (
      chapterOrderOf(snapshot, scene?.chapterId ?? beat.linkedChapterId) ?? beat.order
    );
  };
  const currentOrder = chapterOrderOf(snapshot, snapshot.chapterId);
  if (currentOrder === undefined) return [];

  const drafts: FindingDraft[] = [];
  for (const payoff of snapshot.plotBeats.filter((beat) =>
    PAYOFF.test(`${beat.title} ${beat.description ?? ""}`),
  )) {
    const payoffOrder = orderForBeat(payoff);
    if (payoffOrder === undefined || payoffOrder !== currentOrder) continue;
    for (const setup of snapshot.plotBeats.filter((beat) =>
      PREPARATION.test(`${beat.title} ${beat.description ?? ""}`),
    )) {
      if (setup.id === payoff.id) continue;
      if (setup.scope !== payoff.scope || setup.arcId !== payoff.arcId) continue;
      const setupOrder = orderForBeat(setup);
      if (setupOrder === undefined || setupOrder <= payoffOrder) continue;
      drafts.push({
        type: "beat-payoff-order",
        severity: "warning",
        start: 0,
        end: 1,
        ruleKey: `beat:${setup.id}`,
        message: `O pagamento "${payoff.title}" vem antes da preparação "${setup.title}".`,
      });
    }
  }
  return drafts;
}

export function checkContinuity(snapshot: ContextSnapshot, text: string): FindingDraft[] {
  return [
    ...checkPronounGender(snapshot, text),
    ...checkPovDrift(snapshot, text),
    ...checkTenseDrift(snapshot, text),
    ...checkTimelineOrder(snapshot, text),
    ...checkItemIntroduction(snapshot, text),
    ...checkBeatPayoffOrder(snapshot),
  ];
}
