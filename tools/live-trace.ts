/**
 * How long does the live style model take to settle? For scripted sessions (seeds 101-110), the
 * prediction is recomputed every 30 s from the log so far; "settles at" is the first time after
 * which it always equals the end-of-session prediction.
 *   npx tsx tools/live-trace.ts   -> prints a table and writes eval/live-trace.json
 */
import { writeFileSync } from "node:fs";
import { derive } from "../src/features.ts";
import { POLICIES, simulate } from "../src/sim.ts";
import { predict } from "../src/style.ts";

const seeds = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110];
const out: Record<string, { settle_s: number[]; duration_s: number[]; early: Record<string, number> }> = {};
for (const p of POLICIES) {
  const r = (out[p] = { settle_s: [] as number[], duration_s: [] as number[], early: {} as Record<string, number> });
  for (const seed of seeds) {
    const s = simulate(p, seed);
    const end = s.samples.at(-1)!.t;
    const final = predict(derive(s).features).top.style.id;
    let settle = 0;
    for (let t = 30; t < end; t += 30) {
      const id = predict(derive(s, t).features).top.style.id;
      if (t === 120) r.early[id] = (r.early[id] ?? 0) + 1;
      if (id !== final) settle = t + 30;
    }
    r.settle_s.push(Math.min(settle, end));
    r.duration_s.push(end);
  }
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log("policy\tmedian settle (s)\tmax settle (s)\tmedian length (s)\tlive guess at 2:00");
for (const p of POLICIES) {
  const r = out[p];
  console.log(`${p}\t${med(r.settle_s)}\t${Math.max(...r.settle_s)}\t${Math.round(med(r.duration_s))}\t${JSON.stringify(r.early)}`);
}
writeFileSync("eval/live-trace.json", JSON.stringify({ seeds, step_s: 30, policies: out }, null, 1) + "\n");
