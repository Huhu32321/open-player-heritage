/**
 * Writes the scripted example sessions shown online (one per policy, seeds 201-) to
 * public/sessions/ and refreshes public/sessions/index.json, keeping any non-scripted entries
 * (de-identified play sessions added by tools/deidentify.py).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { POLICIES, simulate } from "../src/sim.ts";
import { toJsonl } from "../src/session.ts";
import { STYLE_BY_ID } from "../src/style.ts";

const idxPath = "public/sessions/index.json";
const old: { file: string; label: string }[] = existsSync(idxPath) ? JSON.parse(readFileSync(idxPath, "utf8")) : [];
const keep = old.filter((e) => !e.file.includes("scripted"));
const made = POLICIES.map((p, i) => {
  const s = simulate(p, 201 + i);
  s.id = `scripted-${p}`;
  const file = `sessions/${s.id}.jsonl`;
  writeFileSync(`public/${file}`, toJsonl(s));
  return { file, label: `Scripted example: ${STYLE_BY_ID.get(p)!.name} policy (not a person)` };
});
writeFileSync(idxPath, JSON.stringify([...keep, ...made], null, 1) + "\n");
console.log(`wrote ${made.length} scripted sessions; ${keep.length} play sessions kept`);
