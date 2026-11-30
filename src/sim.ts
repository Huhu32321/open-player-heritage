/**
 * Scripted players. Four simple policies walk the same Long Room with the same collision rules and
 * log sessions in the same format as a real player, at the same 5 Hz. They exist to (a) sanity-check
 * the style rules and (b) give the explanation eval varied inputs. They are not a model of real
 * people: each policy is written to exhibit one style, so recovering that style is a consistency
 * check, not evidence that the rules describe real players.
 */
import { AISLE, CLUES, REACH, START, free, step, type Clue } from "./world.ts";
import { SAMPLE_DT, newSession, type Session, type Tag } from "./session.ts";

export type Policy = "scanner" | "story" | "wanderer" | "question";
export const POLICIES: Policy[] = ["scanner", "story", "wanderer", "question"];

/** Visitor questions with their intended tag, used only by the simulator. */
const POOL: Record<Tag, string[]> = {
  factual: ["When was this built?", "Who designed the library?", "How many books are here?", "How long is the hall?", "Who made the Swift bust?", "How old is the harp?", "When were the women's busts added?", "What is the globe called?"],
  explanatory: ["Why was the roof raised?", "Why are the shelves empty?", "How did the library get so many books?", "Why is the harp a national symbol?", "Why were there no women's busts before?", "How do they keep the old books safe?", "Why is the Proclamation important?", "How were the busts chosen?"],
  chitchat: ["This place is beautiful!", "Hi, who are you?", "I like the smell of old books.", "Are you a real person?", "Cool.", "It's so quiet in here.", "Do you like working here?", "Thanks!"],
};

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Bot {
  s: Session;
  t: number;
  x: number;
  z: number;
  yaw: number;
  r: () => number;
  found: Set<number>;
}

function tick(b: Bot) {
  b.t += SAMPLE_DT;
  b.s.samples.push({ t: b.t, x: b.x, z: b.z, yaw: b.yaw });
}

function wait(b: Bot, seconds: number, look = 0.6) {
  const n = Math.round(seconds / SAMPLE_DT);
  for (let i = 0; i < n; i++) {
    b.yaw += (b.r() - 0.5) * look;
    tick(b);
  }
}

/** Walk straight towards (tx, tz) with some wobble; gives up after a while if stuck. */
function walk(b: Bot, tx: number, tz: number, speed: number, wobble = 0.15, onStep?: () => void, depth = 0) {
  let best = Math.hypot(tx - b.x, tz - b.z), since = 0;
  for (let guard = 0; guard < 1500; guard++) {
    const d = Math.hypot(tx - b.x, tz - b.z);
    if (d < 0.4) return;
    if (d < best - 0.3) (best = d), (since = 0);
    else if (++since > 12) {
      // no progress: side-step around whatever is in the way, then carry on
      if (depth > 2) return;
      const h0 = Math.atan2(tz - b.z, tx - b.x);
      for (const side of b.r() < 0.5 ? [1, -1] : [-1, 1]) {
        const sx = b.x + Math.cos(h0 + (side * Math.PI) / 2) * 1.4, sz = b.z + Math.sin(h0 + (side * Math.PI) / 2) * 1.4;
        if (!free(sx, sz)) continue;
        walk(b, sx, sz, speed, 0, onStep, depth + 1);
        walk(b, b.x + Math.cos(h0) * 1.6, b.z + Math.sin(h0) * 1.6, speed, 0, onStep, depth + 1);
        break;
      }
      best = Math.hypot(tx - b.x, tz - b.z);
      since = 0;
      continue;
    }
    const h = Math.atan2(tz - b.z, tx - b.x) + (b.r() - 0.5) * 2 * wobble;
    const v = Math.min(speed * SAMPLE_DT, d);
    const n = step(b.x, b.z, Math.cos(h) * v, Math.sin(h) * v);
    b.x = n.x;
    b.z = n.z;
    b.yaw = h;
    tick(b);
    onStep?.();
  }
  if (process.env.SIM_DEBUG) console.error("walk gave up", b.s.id, b.x.toFixed(1), b.z.toFixed(1), "->", tx.toFixed(1), tz.toFixed(1));
}

/** Route through the aisle: out of a bay, along the aisle, into the target bay. */
function travel(b: Bot, tx: number, tz: number, speed: number, wobble?: number, onStep?: () => void) {
  const lane = (b.r() - 0.5) * 1.6;
  if (Math.abs(b.z) > AISLE - 0.3 && Math.abs(tx - b.x) > 1.5) walk(b, b.x, lane, speed, wobble, onStep);
  if (Math.abs(tz) > AISLE - 0.3 && Math.abs(tx - b.x) > 1.5) walk(b, tx, lane, speed, wobble, onStep);
  walk(b, tx, tz, speed, wobble, onStep);
}

/** A standing spot within reach of the clue, on the aisle side. */
function spotFor(c: Clue): { x: number; z: number } {
  for (const d of [1.4, 1.8, 2.2, 1.0]) {
    const z = c.z - Math.sign(c.z || 1) * d * (Math.abs(c.z) > 0.5 ? 1 : 0);
    const x = Math.abs(c.z) > 0.5 ? c.x : c.x - d;
    if (free(x, z)) return { x, z };
  }
  return { x: c.x, z: 0 };
}

function read(b: Bot, c: Clue, seconds: number) {
  b.yaw = Math.atan2(c.z - b.z, c.x - b.x);
  const first = !b.found.has(c.id);
  b.found.add(c.id);
  b.s.events.push({ t: b.t, type: "clue_open", clue: c.id, first });
  wait(b, seconds, 0.05);
  b.s.events.push({ t: b.t, type: "clue_close", clue: c.id });
}

function ask(b: Bot, tag: Tag, typing: number) {
  const list = POOL[tag];
  const text = list[Math.floor(b.r() * list.length)];
  wait(b, typing, 0.1);
  b.s.events.push({ t: b.t, type: "ask", text, tag });
  wait(b, 3 + b.r() * 4, 0.1); // reading the answer
}

const pickTag = (r: () => number, p: [number, number, number]): Tag => {
  const u = r();
  return u < p[0] ? "factual" : u < p[0] + p[1] ? "explanatory" : "chitchat";
};

const near = (b: Bot, reach: number) => CLUES.filter((c) => !b.found.has(c.id) && Math.hypot(c.x - b.x, c.z - b.z) <= reach);

export function simulate(policy: Policy, seed: number): Session {
  const r = rng(seed * 7919 + POLICIES.indexOf(policy));
  const s = newSession("scripted");
  s.id = `${policy}-${seed}`;
  s.policy = policy;
  const b: Bot = { s, t: 0, x: START.x, z: START.z, yaw: START.yaw, r, found: new Set() };
  s.samples.push({ t: 0, x: b.x, z: b.z, yaw: b.yaw });
  wait(b, 2 + r() * 3);

  if (policy === "scanner") {
    // bay by bay from the entrance: right bay, left bay, read whatever is in reach
    const speed = 2.2 + r() * 0.6;
    const grab = () => {
      for (const c of near(b, REACH - 0.5)) read(b, c, 6 + r() * 6);
    };
    for (let bx = 2; bx <= 62; bx += 4) {
      const sides = r() < 0.5 ? [1, -1] : [-1, 1];
      for (const side of sides) {
        travel(b, bx, side * (4.2 + r() * 0.8), speed, 0.08, grab);
        grab();
        walk(b, bx + (r() - 0.5), side * 1, speed, 0.08, grab);
      }
    }
    if (r() < 0.5) ask(b, pickTag(r, [0.7, 0.2, 0.1]), 5);
  } else if (policy === "story") {
    // the thread in order, reading closely; sometimes opens a clue it passes
    const speed = 2 + r() * 0.6;
    const order = [...CLUES].sort((a, c) => a.story - c.story);
    for (const c of order) {
      if (b.found.has(c.id)) continue;
      const sp = spotFor(c);
      travel(b, sp.x, sp.z, speed, 0.1, () => {
        for (const o of near(b, 2)) if (r() < 0.04) read(b, o, 4 + r() * 4);
      });
      read(b, c, 18 + r() * 17);
      if (r() < 0.3) ask(b, pickTag(r, [0.3, 0.6, 0.1]), 6);
    }
  } else if (policy === "wanderer") {
    // random destinations with a wobbly walk; quick looks at clues it bumps into
    const speed = 1.6 + r() * 0.8;
    const until = 360 + r() * 180;
    while (b.t < until) {
      let tx = 0, tz = 0;
      do {
        tx = 1 + r() * 62;
        tz = -5.5 + r() * 11;
      } while (!free(tx, tz));
      // prefer somewhere not too far: wanderers drift
      tx = b.x + (tx - b.x) * (0.3 + r() * 0.5);
      if (!free(tx, tz)) tz = (r() - 0.5) * 2;
      travel(b, tx, tz, speed, 0.55, () => {
        for (const c of near(b, REACH - 0.5)) if (r() < 0.08) read(b, c, 3 + r() * 5);
      });
      if (r() < 0.35) wait(b, 2 + r() * 4, 1.2);
      if (r() < 0.08) ask(b, pickTag(r, [0.4, 0.1, 0.5]), 4);
    }
  } else {
    // nearest unread clue next; asks the guide about most of them
    const speed = 1.8 + r() * 0.5;
    const target = 6 + Math.floor(r() * 4);
    while (b.found.size < target) {
      const c = CLUES.filter((c) => !b.found.has(c.id)).sort((a, d) => Math.hypot(a.x - b.x, a.z - b.z) - Math.hypot(d.x - b.x, d.z - b.z))[0];
      if (!c) break;
      const sp = spotFor(c);
      travel(b, sp.x, sp.z, speed, 0.12);
      read(b, c, 8 + r() * 6);
      const n = r() < 0.2 ? 0 : 1 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) ask(b, pickTag(r, [0.35, 0.55, 0.1]), 6 + r() * 6);
    }
  }
  wait(b, 1);
  s.events.push({ t: b.t, type: "finish" });
  return s;
}
