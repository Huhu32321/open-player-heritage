/**
 * Features of one session (or of the first t seconds of it, for the live model).
 * Pure functions: the page, the simulator check and the eval all call these.
 */
import { CLUE_BY_ID, CLUES, WALKABLE, cellKey } from "./world.ts";
import type { Session, Tag } from "./session.ts";

export interface Stop {
  x: number;
  z: number;
  t0: number;
  t1: number;
}

export interface Features {
  duration_s: number;
  path_m: number;
  /** Share of the walkable floor (2 m cells) visited. */
  coverage: number;
  /** Same, in the first 3 minutes. */
  coverage_3min: number;
  /** Degrees of turning per metre walked (heading sampled once a second). */
  turn_rate: number;
  /** Times the walk along the hall changed direction after at least 8 m each way. */
  reversals: number;
  /** Times the player came back to a floor cell after at least 60 s elsewhere. */
  returns: number;
  /** Stops: at least 3 s within 1.5 m. */
  stops: number;
  dwell_mean_s: number;
  clues_found: number;
  /** |Kendall tau| between discovery order and position along the hall (1 = strictly front to back or back to front). */
  spatial_order: number;
  /** Share of consecutive discoveries that follow the story thread (clue n, then clue n+1). */
  story_order: number;
  /** Mean seconds a clue text stayed open. */
  read_mean_s: number;
  questions: number;
  questions_per_min: number;
  /** Share of questions tagged explanatory ("why / how"). */
  explain_share: number;
}

export interface Derived {
  features: Features;
  stops: Stop[];
  /** Clue ids in order of first opening, with the time. */
  found: { clue: number; t: number }[];
  questions: { t: number; text: string; tag: Tag | null }[];
}

const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);

function kendallTau(a: number[], b: number[]): number {
  let c = 0, d = 0;
  for (let i = 0; i < a.length; i++)
    for (let j = i + 1; j < a.length; j++) {
      const s = Math.sign(a[i] - a[j]) * Math.sign(b[i] - b[j]);
      if (s > 0) c++;
      else if (s < 0) d++;
    }
  return c + d ? (c - d) / (c + d) : 0;
}

export function derive(s: Session, upTo = Infinity): Derived {
  const P = s.samples.filter((p) => p.t <= upTo);
  const E = s.events.filter((e) => e.t <= upTo);
  const end = Math.min(upTo, Math.max(P.at(-1)?.t ?? 0, E.at(-1)?.t ?? 0));

  // path and coverage
  let path = 0;
  for (let i = 1; i < P.length; i++) path += dist(P[i - 1].x, P[i - 1].z, P[i].x, P[i].z);
  const cells = new Set<string>(), cells3 = new Set<string>();
  const lastIn = new Map<string, number>();
  let returns = 0;
  for (const p of P) {
    const k = cellKey(p.x, p.z);
    if (!WALKABLE.has(k)) continue;
    cells.add(k);
    if (p.t <= 180) cells3.add(k);
    const last = lastIn.get(k);
    if (last !== undefined && p.t - last >= 60) returns++;
    lastIn.set(k, p.t);
  }

  // heading changes, once a second, only while moving
  let turn = 0, moved = 0, prevH: number | null = null;
  for (let i = 5; i < P.length; i += 5) {
    const a = P[i - 5], b = P[i];
    const d = dist(a.x, a.z, b.x, b.z);
    if (d < 0.5) {
      prevH = null;
      continue;
    }
    const h = Math.atan2(b.z - a.z, b.x - a.x);
    if (prevH !== null) {
      let dh = Math.abs(h - prevH);
      if (dh > Math.PI) dh = 2 * Math.PI - dh;
      turn += (dh * 180) / Math.PI;
      moved += d;
    }
    prevH = h;
  }

  // reversals along the hall (zig-zag with an 8 m threshold)
  let reversals = 0, dir = 0, hi = P[0]?.x ?? 0, lo = hi;
  for (const p of P) {
    if (dir === 0) {
      hi = Math.max(hi, p.x);
      lo = Math.min(lo, p.x);
      if (p.x - lo >= 8) (dir = 1), (hi = p.x);
      else if (hi - p.x >= 8) (dir = -1), (lo = p.x);
    } else if (dir === 1) {
      if (p.x > hi) hi = p.x;
      else if (hi - p.x >= 8) reversals++, (dir = -1), (lo = p.x);
    } else {
      if (p.x < lo) lo = p.x;
      else if (p.x - lo >= 8) reversals++, (dir = 1), (hi = p.x);
    }
  }

  // stops
  const stops: Stop[] = [];
  let a = 0;
  for (let i = 1; i <= P.length; i++) {
    if (i < P.length && dist(P[a].x, P[a].z, P[i].x, P[i].z) <= 1.5) continue;
    const t0 = P[a]?.t, t1 = P[i - 1]?.t;
    if (t0 !== undefined && t1 - t0 >= 3) stops.push({ x: P[a].x, z: P[a].z, t0, t1 });
    a = i;
  }

  // clues
  const found: { clue: number; t: number }[] = [];
  const opened = new Map<number, number>();
  const reads: number[] = [];
  for (const e of E) {
    if (e.type === "clue_open") {
      if (!found.some((f) => f.clue === e.clue)) found.push({ clue: e.clue, t: e.t });
      opened.set(e.clue, e.t);
    } else if (e.type === "clue_close" && opened.has(e.clue)) {
      reads.push(e.t - opened.get(e.clue)!);
      opened.delete(e.clue);
    }
  }
  for (const [, t0] of opened) reads.push(end - t0); // still open at the cut

  const xs = found.map((f) => CLUE_BY_ID.get(f.clue)!.x);
  const spatial = found.length >= 3 ? Math.abs(kendallTau(found.map((_, i) => i), xs)) : 0;
  let follow = 0;
  for (let i = 1; i < found.length; i++) if (CLUE_BY_ID.get(found[i].clue)!.story === CLUE_BY_ID.get(found[i - 1].clue)!.story + 1) follow++;
  const story = found.length >= 3 ? follow / (found.length - 1) : 0;

  const questions = E.filter((e) => e.type === "ask").map((e) => e as { t: number; text: string; tag: Tag | null });
  const tagged = questions.filter((q) => q.tag);
  const minutes = Math.max(end, 1) / 60;

  return {
    features: {
      duration_s: end,
      path_m: path,
      coverage: cells.size / WALKABLE.size,
      coverage_3min: cells3.size / WALKABLE.size,
      turn_rate: moved > 0 ? turn / moved : 0,
      reversals,
      returns,
      stops: stops.length,
      dwell_mean_s: stops.length ? stops.reduce((s, x) => s + x.t1 - x.t0, 0) / stops.length : 0,
      clues_found: found.length,
      spatial_order: spatial,
      story_order: story,
      read_mean_s: reads.length ? reads.reduce((s, x) => s + x, 0) / reads.length : 0,
      questions: questions.length,
      questions_per_min: questions.length / minutes,
      explain_share: tagged.length ? tagged.filter((q) => q.tag === "explanatory").length / tagged.length : 0,
    },
    stops,
    found,
    questions,
  };
}

export const CLUE_COUNT = CLUES.length;
