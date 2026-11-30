/**
 * Adaptive guide: every few seconds the live style model (features of the session so far) picks
 * a hint policy. Hints are written by code from the game state, not by the LLM, so they work the
 * same online (replay) and locally, and are logged as guide_hint events.
 *
 *   Wanderer         no new clue for 75 s  -> direction to the nearest unread clue
 *   Systematic       moved past unread clues by more than 10 m -> "you passed N clues"
 *   Story Follower   60 s since the last clue without the next one -> repeat the thread hint
 *   Question-Driven  45 s since the last question -> suggest a question about the nearest clue
 * At most one hint per 60 s; none in the first 2 minutes or while the top style has under 50 %
 * confidence (the live model is unreliable early on; see tools/live-trace.ts).
 */
import { derive } from "./features.ts";
import type { Session } from "./session.ts";
import { predict } from "./style.ts";
import { CLUES, CLUE_BY_ID, type Clue } from "./world.ts";

export function direction(fromX: number, fromZ: number, yaw: number, c: Clue): string {
  const dx = c.x - fromX, dz = c.z - fromZ;
  const d = Math.hypot(dx, dz);
  let rel = Math.atan2(dz, dx) - yaw;
  while (rel > Math.PI) rel -= 2 * Math.PI;
  while (rel < -Math.PI) rel += 2 * Math.PI;
  const deg = (rel * 180) / Math.PI;
  const side = Math.abs(deg) < 30 ? "ahead" : Math.abs(deg) > 150 ? "behind you" : deg > 0 ? "to your right" : "to your left";
  return `about ${Math.max(2, Math.round(d / 2) * 2)} m ${side}`;
}

const SUGGEST: Record<number, string> = {
  1: "Who designed this library?",
  2: "Why are so many shelves empty?",
  3: "How many books were kept here?",
  4: "Why was the roof raised in 1860?",
  5: "How did the library get so many books?",
  6: "Who carved the first busts?",
  7: "Who was Jonathan Swift?",
  8: "Why were women's busts added only in 2023?",
  9: "Why is the 1916 Proclamation important?",
  10: "Why is the harp a national symbol?",
};

export class Adapter {
  lastHint = -Infinity;
  styleId: string | null = null;
  styleName = "";
  confidence = 0;

  /** Returns a hint to show, or null. Call every few seconds with the live session. */
  update(s: Session, now: number, pose: { x: number; z: number; yaw: number }): { style: string; text: string } | null {
    if (now < 60) return null;
    const d = derive(s, now);
    const p = predict(d.features);
    this.styleId = p.top.style.id;
    this.styleName = p.top.style.name;
    this.confidence = p.top.confidence;
    if (now - this.lastHint < 60 || now < 120 || p.top.confidence < 0.5) return null;

    const found = new Set(d.found.map((f) => f.clue));
    const unread = CLUES.filter((c) => !found.has(c.id));
    if (!unread.length) return null;
    const lastFind = d.found.at(-1)?.t ?? 0;
    const nearest = [...unread].sort((a, b) => Math.hypot(a.x - pose.x, a.z - pose.z) - Math.hypot(b.x - pose.x, b.z - pose.z))[0];
    let text: string | null = null;

    if (this.styleId === "wanderer" && now - lastFind > 75) {
      text = `There is a clue you have not read ${direction(pose.x, pose.z, pose.yaw, nearest)}: "${nearest.title}".`;
    } else if (this.styleId === "scanner") {
      const behind = unread.filter((c) => c.x < pose.x - 10);
      if (behind.length) text = `You have passed ${behind.length} clue${behind.length > 1 ? "s" : ""} in the bays behind you. Worth a look before the far end?`;
    } else if (this.styleId === "story" && d.found.length && now - lastFind > 60) {
      const last = CLUE_BY_ID.get(d.found.at(-1)!.clue)!;
      const next = CLUES.find((c) => c.story === last.story + 1);
      if (next && !found.has(next.id)) text = `The thread continues: ${last.next}`;
    } else if (this.styleId === "question") {
      const lastQ = d.questions.at(-1)?.t ?? 0;
      if (now - lastQ > 45) text = `Curious about "${nearest.title}"? You could ask me: "${SUGGEST[nearest.id]}"`;
    }
    if (!text) return null;
    this.lastHint = now;
    return { style: this.styleName, text };
  }
}
