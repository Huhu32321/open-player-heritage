/**
 * Records what the online (replay) copy shows, with the real model (temperature 0):
 *   public/replay/guide.json         answer + tag for each suggested question chip
 *   public/replay/explanations.json  the worded explanation for each example session
 * The guide is asked from a neutral state (at the entrance, no clues found), since the online copy
 * cannot know the visitor's state in advance. "Where should I go next?" is answered by code in the page.
 *   npx tsx tools/record-replay.ts
 */
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { chat } from "../core/llm/chat.ts";
import { directTransport } from "../core/replay/node.ts";
import { derive } from "../src/features.ts";
import { explain, guideRequest, tagRequest, type Explained } from "../src/llm.ts";
import { fromJsonl } from "../src/session.ts";
import { predict, templateExplanation } from "../src/style.ts";
import { CLUES, START, describePlace } from "../src/world.ts";

const t = directTransport();
const CHIPS = ["Where should I go next?", "Why are so many shelves empty?", "Who designed the library?", "Why was the roof raised in 1860?", "Why is the harp a national symbol?", "This place is beautiful!"];

const guide: Record<string, { answer: string; tag: string }> = {};
const ctx = { place: describePlace(START.x, START.z), foundTitles: [], unfound: CLUES.map((c) => ({ title: c.title, where: describePlace(c.x, c.z) })) };
for (const q of CHIPS) {
  const tag = await chat(t, tagRequest(q));
  const a = q === CHIPS[0] ? { text: "", error: undefined } : await chat(t, guideRequest(q, ctx, []));
  if (tag.error || a.error) throw new Error(`${q}: ${tag.error?.message ?? a.error?.message}`);
  guide[q] = { answer: a.text.trim(), tag: tag.json!.tag };
  console.log(`[${guide[q].tag}] ${q}\n  ${guide[q].answer}`);
}
writeFileSync("public/replay/guide.json", JSON.stringify(guide, null, 1) + "\n");

const explanations: Record<string, Explained> = {};
const index: { file: string }[] = JSON.parse(readFileSync("public/sessions/index.json", "utf8"));
for (const e of index) {
  const s = fromJsonl(readFileSync(`public/${e.file}`, "utf8"));
  const f = derive(s).features;
  const tpl = templateExplanation(predict(f), f);
  const x = await explain(tpl.text, (o) => chat(t, o));
  explanations[s.id] = x;
  console.log(`\n${s.id} (${x.source}, ${x.rejected.length} rejected)\n  ${x.text}`);
}
writeFileSync("public/replay/explanations.json", JSON.stringify(explanations, null, 1) + "\n");
