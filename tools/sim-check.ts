/**
 * Consistency check of the style rules on scripted players.
 *   npx tsx tools/sim-check.ts tune     seeds 1-5   (used while choosing thresholds)
 *   npx tsx tools/sim-check.ts check    seeds 101-110 (held out; run once after the thresholds are committed)
 * Prints per-session features and the confusion matrix; `check` also writes eval/sim-check.json.
 */
import { writeFileSync } from "node:fs";
import { derive, type Features } from "../src/features.ts";
import { POLICIES, simulate } from "../src/sim.ts";
import { STYLES, predict } from "../src/style.ts";

const which = process.argv[2] ?? "tune";
const seeds = which === "check" ? [101, 102, 103, 104, 105, 106, 107, 108, 109, 110] : [1, 2, 3, 4, 5];
const ID: Record<string, string> = { scanner: "scanner", story: "story", wanderer: "wanderer", question: "question" };
const cols: (keyof Features)[] = ["duration_s", "coverage_3min", "spatial_order", "story_order", "reversals", "returns", "turn_rate", "read_mean_s", "questions_per_min", "explain_share", "clues_found"];

const confusion: Record<string, Record<string, number>> = {};
const rows: unknown[] = [];
console.log(["session", ...cols, "pred", "conf"].join("\t"));
for (const p of POLICIES)
  for (const seed of seeds) {
    const s = simulate(p, seed);
    const { features } = derive(s);
    const pr = predict(features);
    (confusion[p] ??= {})[pr.top.style.id] = (confusion[p][pr.top.style.id] ?? 0) + 1;
    rows.push({ id: s.id, policy: p, predicted: pr.top.style.id, confidence: pr.top.confidence, features });
    console.log([s.id, ...cols.map((c) => (features[c] as number).toFixed(2)), pr.top.style.id + (pr.top.style.id === ID[p] ? "" : " ✗"), pr.top.confidence.toFixed(2)].join("\t"));
  }
console.log("\nconfusion (rows = policy, cols = predicted)");
console.log(["", ...STYLES.map((s) => s.id)].join("\t"));
let hit = 0, n = 0;
for (const p of POLICIES) {
  console.log([p, ...STYLES.map((s) => confusion[p]?.[s.id] ?? 0)].join("\t"));
  hit += confusion[p]?.[ID[p]] ?? 0;
  n += seeds.length;
}
console.log(`agreement ${hit}/${n}`);
if (which === "check") writeFileSync("eval/sim-check.json", JSON.stringify({ seeds, agreement: hit / n, confusion, rows }, null, 1) + "\n");
