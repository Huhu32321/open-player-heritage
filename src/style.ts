/**
 * The exploration-style model: readable threshold rules from src/model/styles.json, scored on the
 * features, plus the template explanation whose numbers all come from the features.
 */
import config from "./model/styles.json";
import type { Features } from "./features.ts";

export type Op = ">" | "<";
export interface Rule {
  feature: keyof Features;
  op: Op;
  value: number;
  band: number;
  weight: number;
  says: string;
}
export interface Style {
  id: string;
  name: string;
  blurb: string;
  rules: Rule[];
}
export const STYLES = config.styles as Style[];
export const STYLE_BY_ID = new Map(STYLES.map((s) => [s.id, s]));

/** How each feature is shown. Every number in an explanation is produced by this function. */
export function fmt(f: keyof Features, v: number): string {
  switch (f) {
    case "coverage":
    case "coverage_3min":
    case "story_order":
    case "explain_share":
      return `${Math.round(v * 100)}%`;
    case "spatial_order":
      return v.toFixed(2);
    case "read_mean_s":
    case "dwell_mean_s":
    case "duration_s":
      return `${Math.round(v)} seconds`;
    case "path_m":
      return `${Math.round(v)} metres`;
    case "turn_rate":
      return `${Math.round(v)} degrees`;
    case "questions_per_min":
      return v.toFixed(1);
    default:
      return String(Math.round(v));
  }
}

export const FEATURE_LABEL: Record<keyof Features, string> = {
  duration_s: "Time played",
  path_m: "Distance walked",
  coverage: "Floor covered",
  coverage_3min: "Floor covered in first 3 min",
  turn_rate: "Turning per metre",
  reversals: "Turn-backs along the hall",
  returns: "Returns to earlier spots",
  stops: "Stops (≥ 3 s)",
  dwell_mean_s: "Mean stop length",
  clues_found: "Clues found",
  spatial_order: "Order follows the hall (0–1)",
  story_order: "Moves that follow the story",
  read_mean_s: "Mean reading time",
  questions: "Questions asked",
  questions_per_min: "Questions per minute",
  explain_share: "Why / how questions",
};

/** 0..1: how far the rule holds (0.5 exactly at the threshold, linear over ±band). */
export function satisfaction(r: Rule, v: number): number {
  const d = r.op === ">" ? v - r.value : r.value - v;
  return Math.min(1, Math.max(0, 0.5 + d / (2 * r.band)));
}

export interface RuleResult extends Rule {
  observed: number;
  sat: number;
  /** false when the feature says nothing yet (e.g. clue order with fewer than 3 clues found). */
  applies: boolean;
}

const ORDER_FEATURES = new Set<keyof Features>(["spatial_order", "story_order"]);
export const applies = (r: Rule, f: Features) => !(ORDER_FEATURES.has(r.feature) && f.clues_found < 3) && !(r.feature === "explain_share" && f.questions < 2);
export interface StyleScore {
  style: Style;
  score: number;
  confidence: number;
  rules: RuleResult[];
}
export interface Prediction {
  ranked: StyleScore[];
  top: StyleScore;
}

export function predict(f: Features): Prediction {
  const scored = STYLES.map((style) => {
    const rules = style.rules.map((r) => ({ ...r, observed: f[r.feature], sat: satisfaction(r, f[r.feature]), applies: applies(r, f) }));
    const live = rules.filter((r) => r.applies);
    const w = live.reduce((s, r) => s + r.weight, 0);
    const score = w ? live.reduce((s, r) => s + r.weight * r.sat, 0) / w : 0;
    return { style, score, confidence: 0, rules };
  });
  const total = scored.reduce((s, x) => s + x.score, 0) || 1;
  for (const s of scored) s.confidence = s.score / total;
  scored.sort((a, b) => b.score - a.score);
  return { ranked: scored, top: scored[0] };
}

const fill = (t: string, f: Features) => t.replace(/\{(\w+)\}/g, (_, k) => fmt(k as keyof Features, f[k as keyof Features]));

export interface TemplateExplanation {
  sentences: string[];
  text: string;
}

/**
 * The explanation, built only from features and rules. An LLM may later reword it
 * (src/explain.ts), but every number it may use is in here.
 */
export function templateExplanation(p: Prediction, f: Features): TemplateExplanation {
  const top = p.top;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const held = top.rules.filter((r) => r.applies && r.sat >= 0.5).sort((a, b) => b.weight * b.sat - a.weight * a.sat);
  const sentences: string[] = [];
  sentences.push(`The model reads your visit as ${article(top.style.name)} ${top.style.name}, someone who ${top.style.blurb} (confidence ${pct(top.confidence)}).`);
  if (held.length) sentences.push(`The main evidence: ${held.slice(0, 3).map((r) => fill(r.says, f)).join("; ")}.`);
  else sentences.push("None of its rules held clearly, so this is a weak guess.");
  const second = p.ranked[1];
  const secondRule = second.rules.filter((r) => r.applies && r.sat >= 0.5).sort((a, b) => b.weight * b.sat - a.weight * a.sat)[0];
  if (secondRule && second.confidence >= 0.2) sentences.push(`There is also some ${second.style.name} in it (${pct(second.confidence)}): ${fill(secondRule.says, f)}.`);
  return { sentences, text: sentences.join(" ") };
}

const article = (w: string) => (/^[AEIOU]/.test(w) ? "an" : "a");
