/**
 * Every model call the page makes, built here so the eval sends exactly the same requests.
 *   tagRequest       label a visitor question: factual / explanatory / chitchat
 *   guideRequest     the guide's answer
 *   polishRequest    reword the template explanation (numbers fixed by code, checked afterwards)
 *   freeExplainRequest   baseline used only in the eval: the model writes the explanation itself
 */
import { z } from "zod";
import type { ChatOptions } from "../core/llm/chat.ts";
import type { Features } from "./features.ts";
import { FEATURE_LABEL, fmt, type Prediction } from "./style.ts";
import { CLUES } from "./world.ts";

// ---------- question tags ----------

export const TagReply = z.object({ tag: z.enum(["factual", "explanatory", "chitchat"]) });

const TAG_SYSTEM = `You label questions that visitors type to a museum guide in a game set in a historic library.
Labels:
- factual: asks for a specific fact (a date, a name, a number, what or where something is).
- explanatory: asks why or how something came to be, or for reasons, causes, meaning or significance.
- chitchat: greetings, thanks, reactions, small talk, or remarks that do not ask about the place.
Reply with JSON: {"tag": "<label>"}.`;

export function tagRequest(question: string): ChatOptions<typeof TagReply> {
  return { system: TAG_SYSTEM, messages: [{ role: "user", content: question }], jsonSchema: TagReply, maxTokens: 30 };
}

// ---------- the guide ----------

export const GUIDE_SYSTEM = `You are the guide in a small exploration game set in a simplified 3D model of the Long Room of the Old Library at Trinity College Dublin. The visitor walks around, finds ten clue plaques, and can ask you anything.

Keep replies short and spoken in style: 1 to 3 sentences. Be warm and curious, never lecture.

Use only these facts; if asked for a specific you do not have (a date, a number, a name), say you are not sure rather than guess:
${CLUES.map((c) => `- ${c.text}`).join("\n")}
- The room is about 65 metres long. The game's model is a simplified low-poly stand-in, not a scan of the real room.

Do not reveal where clues are unless the visitor asks for directions; then use the position notes you are given.
Stay on this room and related Trinity topics, and steer gently back if asked about something else.`;

export interface GuideContext {
  place: string;
  foundTitles: string[];
  /** Clues not found yet, with a rough direction from the player. */
  unfound: { title: string; where: string }[];
}

export function guideRequest(question: string, ctx: GuideContext, history: { q: string; a: string }[]): ChatOptions {
  const state = [
    `Visitor is ${ctx.place}.`,
    `Clues found (${ctx.foundTitles.length} of ${CLUES.length}): ${ctx.foundTitles.join("; ") || "none yet"}.`,
    `Position notes for clues not found yet: ${ctx.unfound.map((u) => `${u.title}: ${u.where}`).join("; ") || "none"}.`,
  ].join("\n");
  const messages = history.slice(-4).flatMap((h) => [
    { role: "user" as const, content: h.q },
    { role: "assistant" as const, content: h.a },
  ]);
  messages.push({ role: "user", content: `[game state]\n${state}\n\n[visitor]\n${question}` });
  return { system: GUIDE_SYSTEM, messages, maxTokens: 220 };
}

// ---------- explanation: polish with fixed numbers ----------

export const ExplainReply = z.object({ text: z.string() });

const POLISH_SYSTEM = `You turn a player model's notes into a short, friendly paragraph addressed to the player ("you").
Rules:
- Keep every number exactly as written in the notes, with its unit. Do not round, convert or combine numbers.
- Do not add any number, count, time, share or comparison that is not in the notes, in digits or in words.
- Do not add claims about the player that are not in the notes.
- You may reorder the points, add connecting words and change the tone. 2 to 4 sentences.
Reply with JSON: {"text": "<paragraph>"}.`;

export function polishRequest(templateText: string, feedback?: string): ChatOptions<typeof ExplainReply> {
  const messages = [{ role: "user" as const, content: `Notes:\n${templateText}` }];
  if (feedback) messages.push({ role: "user", content: feedback });
  return { system: POLISH_SYSTEM, messages, jsonSchema: ExplainReply, maxTokens: 300 };
}

// ---------- explanation: free baseline (eval only) ----------

const FREE_SYSTEM = `You explain a player model to the player in a short, friendly paragraph addressed to them ("you"), 2 to 4 sentences. You get the features measured from their play session and the model's style scores. Say which style the model chose and why, citing the evidence.
Reply with JSON: {"text": "<paragraph>"}.`;

export function featureTable(f: Features): string {
  return (Object.keys(FEATURE_LABEL) as (keyof Features)[]).map((k) => `- ${FEATURE_LABEL[k]}: ${fmt(k, f[k])}`).join("\n");
}

export function predictionTable(p: Prediction): string {
  return p.ranked
    .map((s) => {
      const rules = s.rules.map((r) => `${FEATURE_LABEL[r.feature]} ${r.op} ${fmt(r.feature, r.value)}: ${r.sat >= 0.5 ? "holds" : "does not hold"}`).join("; ");
      return `- ${s.style.name}: confidence ${Math.round(s.confidence * 100)}% (${rules})`;
    })
    .join("\n");
}

export function freeExplainRequest(f: Features, p: Prediction): ChatOptions<typeof ExplainReply> {
  return {
    system: FREE_SYSTEM,
    messages: [{ role: "user", content: `Features:\n${featureTable(f)}\n\nStyle scores (highest first):\n${predictionTable(p)}` }],
    jsonSchema: ExplainReply,
    maxTokens: 300,
  };
}

// ---------- the number check ----------

const WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
  twice: 2, double: 2, half: 0.5, third: 3, thirds: 3, quarter: 4, quarters: 4,
};

/** Every number in a text: digits (12, 0.96, 70%) and number words ("three", "twice", "half"). */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\d+(?:\.\d+)?/g)) out.push(parseFloat(m[0]));
  for (const m of text.toLowerCase().matchAll(/[a-z]+/g)) if (m[0] in WORDS) out.push(WORDS[m[0]]);
  return out;
}

/** Numbers in `text` that do not appear in `source` (compared as values, so 0.96 = 0.960). */
export function unsupportedNumbers(text: string, source: string): number[] {
  const ok = new Set(numbersIn(source).map((n) => n.toFixed(4)));
  return numbersIn(text).filter((n) => !ok.has(n.toFixed(4)));
}

export interface Explained {
  text: string;
  /** "llm" = reworded and passed the check; "template" = the check failed twice (or no model), template shown. */
  source: "llm" | "template";
  attempts: number;
  rejected: { text: string; bad: number[] }[];
}

type AskFn = (o: ChatOptions<typeof ExplainReply>) => Promise<{ json?: { text: string }; error?: { message: string } }>;

/** Template -> LLM rewording -> number check -> one retry with feedback -> else the template itself. */
export async function explain(templateText: string, ask: AskFn): Promise<Explained> {
  const rejected: Explained["rejected"] = [];
  let feedback: string | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await ask(polishRequest(templateText, feedback));
    if (r.error || !r.json) break;
    const bad = unsupportedNumbers(r.json.text, templateText);
    if (!bad.length) return { text: r.json.text, source: "llm", attempts: attempt, rejected };
    rejected.push({ text: r.json.text, bad });
    feedback = `Your paragraph used numbers that are not in the notes: ${[...new Set(bad)].join(", ")}. Rewrite it using only the numbers in the notes, exactly as written.`;
  }
  return { text: templateText, source: "template", attempts: rejected.length, rejected };
}
