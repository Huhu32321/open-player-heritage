import "../core/ui-kit/theme.css";
import "./app.css";
import { chat } from "../core/llm/chat.ts";
import { getMode, transportFor } from "../core/replay/mode.ts";
import { createThread, mountModeBar } from "../core/ui-kit/components.ts";
import { initDemoMode } from "../core/record/demo-mode.ts";
import { Adapter, direction } from "./adapt.ts";
import { derive } from "./features.ts";
import { explain, guideRequest, tagRequest, type Explained } from "./llm.ts";
import { renderOPM } from "./opm.ts";
import { Scene3D } from "./scene3d.ts";
import { SAMPLE_DT, fromJsonl, newSession, toJsonl, type GameEvent, type Session, type Tag } from "./session.ts";
import { STYLE_BY_ID } from "./style.ts";
import { CLUES, CLUE_BY_ID, REACH, START, describePlace, step } from "./world.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const mode = getMode();
const transport = transportFor(mode);
const demo = initDemoMode();
mountModeBar(mode);

const LIMIT = 600; // seconds
const SPEED = 2.5; // m/s
const TURN = 1.8; // rad/s with arrow keys

// ---------- recorded material for the online (replay) copy ----------
type GuideRec = Record<string, { answer: string; tag: Tag }>;
let guideRec: GuideRec = {};
let explainRec: Record<string, Explained> = {};
interface ExampleInfo { file: string; label: string }
let examples: ExampleInfo[] = [];
const loaded = Promise.all([
  fetch("replay/guide.json").then((r) => (r.ok ? r.json() : {})).then((j) => (guideRec = j)).catch(() => {}),
  fetch("replay/explanations.json").then((r) => (r.ok ? r.json() : {})).then((j) => (explainRec = j)).catch(() => {}),
  fetch("sessions/index.json").then((r) => (r.ok ? r.json() : [])).then((j) => (examples = j)).catch(() => {}),
]);

const CHIPS = ["Where should I go next?", "Why are so many shelves empty?", "Who designed the library?", "Why was the roof raised in 1860?", "Why is the harp a national symbol?", "This place is beautiful!"];
const WHERE_NEXT = CHIPS[0];

// ---------- state ----------
let scene: Scene3D | null = null;
let session: Session = newSession();
let pose = { ...START };
let clock = 0; // game seconds
let sampleAcc = 0;
let running = false;
let openClue: number | null = null;
let walkTarget: { x: number; z: number } | null = null;
let adapter = new Adapter();
let history: { q: string; a: string }[] = [];
let busy = false;
let watching: Session | null = null; // scripted playback
let watchIdx = 0;
const keys = new Set<string>();
const thread = createThread();
$("thread").append(thread.el);

const log = (e: GameEvent) => session.events.push(e);
const found = () => new Set(session.events.filter((e) => e.type === "clue_open").map((e) => (e as { clue: number }).clue));

function toast(text: string, ms = 3500) {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout((toast as any).timer);
  (toast as any).timer = setTimeout(() => (t.hidden = true), ms);
}

// ---------- screens ----------
function show(which: "intro" | "game" | "opm") {
  $("intro").hidden = which !== "intro";
  $("game").hidden = which !== "game";
  $("opmPage").hidden = which !== "opm";
}

function startGame(scripted?: Session) {
  show("game");
  if (!scene) scene = new Scene3D($("view"));
  scene.resetMarkers();
  scene.resize();
  session = newSession();
  pose = { ...START };
  clock = 0;
  sampleAcc = 0;
  openClue = null;
  walkTarget = null;
  adapter = new Adapter();
  history = [];
  thread.clear();
  closeClue(false);
  $("live").hidden = true;
  watching = scripted ?? null;
  watchIdx = 0;
  ($("q") as HTMLInputElement).disabled = !!scripted;
  session.samples.push({ t: 0, ...pose });
  greet();
  running = true;
  updateHud();
  if (scripted) demo.caption("A scripted player, sped up 8×", 4000);
}

function greet() {
  const b = document.createElement("div");
  b.className = "uk-bubble ai";
  b.textContent = watching
    ? "This is a scripted player, replayed at 8× speed. Its model appears at the end."
    : "Welcome to the Long Room. Walk around, read the glowing clues, and ask me anything about the place.";
  thread.el.append(b);
}

function finish() {
  if (!running) return;
  running = false;
  closeClue(true);
  if (!watching) log({ t: clock, type: "finish" });
  const s = watching ?? session;
  if (!watching) saveLocal(s);
  openModel(s, watching ? labelFor(s) : "Your session", !watching);
}

// ---------- the game loop ----------
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (running && scene) {
    if (watching) playbackStep(dt);
    else {
      move(dt);
      clock += dt;
      sampleAcc += dt;
      while (sampleAcc >= SAMPLE_DT) {
        sampleAcc -= SAMPLE_DT;
        session.samples.push({ t: Math.round(session.samples.length * SAMPLE_DT * 100) / 100, x: pose.x, z: pose.z, yaw: pose.yaw });
      }
      if (openClue) {
        const c = CLUE_BY_ID.get(openClue)!;
        if (Math.hypot(c.x - pose.x, c.z - pose.z) > REACH + 1.5) closeClue(true);
      }
      if (clock >= LIMIT) finish();
    }
    scene.setPose(pose.x, pose.z, pose.yaw);
    updateHud();
  }
  scene?.render(now / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function move(dt: number) {
  let fwd = 0, side = 0, turn = 0;
  if (keys.has("w") || keys.has("arrowup")) fwd += 1;
  if (keys.has("s") || keys.has("arrowdown")) fwd -= 1;
  if (keys.has("a")) side -= 1;
  if (keys.has("d")) side += 1;
  if (keys.has("arrowleft")) turn -= 1;
  if (keys.has("arrowright")) turn += 1;
  pose.yaw += turn * TURN * dt;
  if (fwd || side) walkTarget = null;
  let dx = 0, dz = 0;
  if (fwd || side) {
    const n = Math.hypot(fwd, side);
    const cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw);
    // forward = (cos, sin); right = (-sin, cos)
    dx = ((fwd * cy - side * sy) / n) * SPEED * dt;
    dz = ((fwd * sy + side * cy) / n) * SPEED * dt;
  } else if (walkTarget) {
    const d = Math.hypot(walkTarget.x - pose.x, walkTarget.z - pose.z);
    if (d < 0.25) walkTarget = null;
    else {
      const v = Math.min(d, SPEED * dt);
      dx = ((walkTarget.x - pose.x) / d) * v;
      dz = ((walkTarget.z - pose.z) / d) * v;
      // turn smoothly towards the walking direction
      const want = Math.atan2(dz, dx);
      let diff = want - pose.yaw;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      pose.yaw += diff * Math.min(1, dt * 4);
    }
  }
  if (dx || dz) {
    const n = step(pose.x, pose.z, dx, dz);
    if (walkTarget && Math.hypot(n.x - pose.x, n.z - pose.z) < 1e-4) walkTarget = null; // blocked
    pose.x = n.x;
    pose.z = n.z;
  }
}

// scripted playback: replays a recorded session's poses and events at 8x
function playbackStep(dt: number) {
  const s = watching!;
  clock += dt * 8;
  while (watchIdx < s.samples.length && s.samples[watchIdx].t <= clock) {
    const p = s.samples[watchIdx++];
    pose = { x: p.x, z: p.z, yaw: p.yaw };
  }
  for (const e of s.events) {
    if (e.t > clock || e.t <= clock - dt * 8) continue;
    if (e.type === "clue_open") showClue(e.clue);
    else if (e.type === "clue_close") closeClue(false);
    else if (e.type === "ask") thread.user(e.text);
  }
  if (watchIdx >= s.samples.length) finish();
}

function updateHud() {
  const s = watching ?? session;
  const n = new Set(s.events.filter((e) => e.type === "clue_open" && e.t <= clock).map((e) => (e as { clue: number }).clue)).size;
  $("clueCount").textContent = `${n} / ${CLUES.length} clues`;
  const t = Math.min(clock, watching ? clock : LIMIT);
  $("timer").textContent = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")} / ${watching ? "8× replay" : "10:00"}`;
}

// ---------- adaptive guide ----------
setInterval(() => {
  if (!running || watching) return;
  const hint = adapter.update(session, clock, pose);
  const live = $("live");
  if (adapter.styleId) {
    live.textContent = `model: ${adapter.styleName} ${Math.round(adapter.confidence * 100)}%`;
    live.hidden = !($("showLive") as HTMLInputElement).checked;
  }
  if (hint) {
    log({ t: clock, type: "guide_hint", style: hint.style, text: hint.text });
    const b = document.createElement("div");
    b.className = "uk-bubble ai hint";
    b.textContent = hint.text;
    const foot = document.createElement("div");
    foot.className = "foot";
    foot.textContent = `hint chosen for: ${hint.style}`;
    b.append(foot);
    thread.el.append(b);
    scrollThread();
    toast(`Guide: ${hint.text}`, 6000);
    demo.caption(`Adaptive hint for a ${hint.style}`, 4000);
  }
}, 5000);
$("showLive").onchange = () => ($("live").hidden = !($("showLive") as HTMLInputElement).checked || !adapter.styleId);

// ---------- clues ----------
function showClue(id: number) {
  const c = CLUE_BY_ID.get(id)!;
  $("clueNo").textContent = `${c.id} of ${CLUES.length}`;
  $("clueTitle").textContent = c.title;
  $("clueText").textContent = c.text;
  $("clueNext").textContent = c.next;
  $("cluePanel").hidden = false;
  scene?.setFound(id);
}

function openClueAt(id: number) {
  const c = CLUE_BY_ID.get(id)!;
  const d = Math.hypot(c.x - pose.x, c.z - pose.z);
  if (d > REACH) {
    toast(`Walk closer to read this (${Math.round(d)} m away).`);
    walkTarget = { x: c.x - Math.sign(c.x - pose.x) * 1.2, z: Math.abs(c.z) > 3 ? c.z * 0.7 : c.z + (c.z >= 0 ? -1 : 1) };
    return;
  }
  if (openClue === id) return;
  closeClue(true);
  const first = !found().has(id);
  log({ t: clock, type: "clue_open", clue: id, first });
  openClue = id;
  showClue(id);
  if (first && found().size === 1) demo.caption("Every step, read and question is logged at 5 Hz", 4000);
}

function closeClue(logIt: boolean) {
  if (openClue !== null && logIt && !watching) log({ t: clock, type: "clue_close", clue: openClue });
  openClue = null;
  $("cluePanel").hidden = true;
}
$("clueClose").onclick = () => closeClue(true);

// ---------- input ----------
const view = $("view");
let drag: { x: number; y: number; moved: number } | null = null;
view.addEventListener("pointerdown", (e) => {
  drag = { x: e.clientX, y: e.clientY, moved: 0 };
  view.setPointerCapture(e.pointerId);
});
view.addEventListener("pointermove", (e) => {
  if (!drag || !scene || watching) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  drag.x = e.clientX;
  drag.y = e.clientY;
  pose.yaw += dx * 0.005;
  scene.pitch = Math.max(-0.9, Math.min(0.9, scene.pitch - dy * 0.004));
});
view.addEventListener("pointerup", (e) => {
  const wasClick = drag && drag.moved < 6;
  drag = null;
  if (!wasClick || !scene || !running || watching) return;
  const hit = scene.pick(e.clientX, e.clientY);
  if (hit.clue) openClueAt(hit.clue);
  else if (hit.floor) walkTarget = hit.floor;
});
addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).tagName === "INPUT") return;
  const k = e.key.toLowerCase();
  if (k === "escape") closeClue(true);
  if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
    keys.add(k);
    e.preventDefault();
  }
});
addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
addEventListener("blur", () => keys.clear());

// ---------- guide ----------
function scrollThread() {
  const w = $("thread");
  w.scrollTop = w.scrollHeight;
}

for (const q of CHIPS) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip";
  b.textContent = q;
  b.onclick = () => ask(q);
  $("chips").append(b);
}
$("askForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = ($("q") as HTMLInputElement).value.trim();
  if (!q) return;
  ($("q") as HTMLInputElement).value = "";
  ask(q);
});

function whereNext(): string {
  const f = found();
  const unread = CLUES.filter((c) => !f.has(c.id));
  if (!unread.length) return "You have found all ten clues. Press Finish to see your player model.";
  const last = session.events.filter((e) => e.type === "clue_open").at(-1) as { clue: number } | undefined;
  const nextStory = last ? CLUES.find((c) => c.story === CLUE_BY_ID.get(last.clue)!.story + 1 && !f.has(c.id)) : CLUES.find((c) => c.story === 1);
  const nearest = [...unread].sort((a, b) => Math.hypot(a.x - pose.x, a.z - pose.z) - Math.hypot(b.x - pose.x, b.z - pose.z))[0];
  const parts = [`The nearest clue you have not read, "${nearest.title}", is ${direction(pose.x, pose.z, pose.yaw, nearest)}.`];
  if (nextStory && nextStory.id !== nearest.id) parts.push(`If you are following the thread, "${nextStory.title}" is ${direction(pose.x, pose.z, pose.yaw, nextStory)}.`);
  return parts.join(" ");
}

async function ask(q: string) {
  if (busy || !running || watching) return;
  busy = true;
  const ev = { t: clock, type: "ask" as const, text: q, tag: null as Tag | null };
  log(ev);
  thread.user(q);
  const pending = thread.pending();
  scrollThread();

  let answer: string;
  let note = "";
  if (q === WHERE_NEXT) {
    answer = whereNext();
    note = "directions computed from the game state";
    ev.tag = guideRec[q]?.tag ?? "factual";
    if (mode !== "replay") void tagIt(ev);
  } else if (mode === "replay") {
    await new Promise((ok) => setTimeout(ok, 400));
    const rec = guideRec[q];
    answer = rec?.answer ?? "This online copy only has recorded answers for the suggested questions above. Run it locally to ask anything (see the README).";
    ev.tag = rec?.tag ?? null;
    note = rec ? "recorded answer" : "";
  } else {
    const f = found();
    const ctx = {
      place: describePlace(pose.x, pose.z),
      foundTitles: CLUES.filter((c) => f.has(c.id)).map((c) => c.title),
      unfound: CLUES.filter((c) => !f.has(c.id)).map((c) => ({ title: c.title, where: `${direction(pose.x, pose.z, pose.yaw, c)}, ${describePlace(c.x, c.z)}` })),
    };
    void tagIt(ev);
    const r = await chat(transport, guideRequest(q, ctx, history));
    answer = r.error ? `⚠ ${r.error.message}` : r.text.trim();
    if (!r.error) history.push({ q, a: answer });
    note = r.error ? "" : `${r.model} · ${r.latencyMs} ms`;
  }
  const b = document.createElement("div");
  b.className = "uk-bubble ai";
  b.textContent = answer;
  if (note) {
    const foot = document.createElement("div");
    foot.className = "foot debug";
    foot.textContent = note;
    b.append(foot);
  }
  pending.replaceWith(b);
  scrollThread();
  busy = false;
}

async function tagIt(ev: { text: string; tag: Tag | null }) {
  const r = await chat(transport, tagRequest(ev.text));
  if (!r.error && r.json) ev.tag = r.json.tag;
}

// ---------- the model page ----------
const sessions = new Map<string, { s: Session; label: string; mine: boolean }>();

function labelFor(s: Session) {
  if (s.source === "scripted") return `Scripted example (${STYLE_BY_ID.get(s.policy ?? "")?.name ?? s.policy} policy, not a person)`;
  return examples.find((e) => e.file.includes(s.id))?.label ?? `Session ${s.id}`;
}

function saveLocal(s: Session) {
  try {
    sessionStorage.setItem("opm-last", toJsonl(s));
  } catch {
    /* storage unavailable: keep in memory only */
  }
  // local dev only: keep a raw copy for the author's own playtests (never on Pages)
  if (import.meta.env.DEV) fetch("/__save-session", { method: "POST", body: toJsonl(s) }).catch(() => {});
}

async function getExplanation(s: Session, templateText: string): Promise<Explained> {
  const rec = explainRec[s.id];
  if (rec && rec.source === "llm") return rec;
  if (mode === "replay") return { text: templateText, source: "template", attempts: 0, rejected: [] };
  return explain(templateText, (o) => chat(transport, o));
}

function verdictOf(s: Session) {
  const v = s.events.filter((e) => e.type === "verdict").at(-1) as Extract<GameEvent, { type: "verdict" }> | undefined;
  return v ? { model: v.model, player: v.player, agree: v.agree, reason: v.reason } : null;
}

function openModel(s: Session, label: string, mine: boolean) {
  sessions.set(s.id, { s, label, mine });
  show("opm");
  refreshPicker(s.id);
  renderOPM($("opm"), s, {
    label,
    explain: (t) => getExplanation(s, t),
    verdict: verdictOf(s),
    onVerdict: mine
      ? (v) => {
          s.events.push({ t: s.events.at(-1)?.t ?? 0, type: "verdict", ...v });
          saveLocal(s);
        }
      : undefined,
  });
  scrollTo(0, 0);
  demo.caption("The open player model: path, timeline, style, and the rules behind it", 5000);
}

function refreshPicker(current: string) {
  const pick = $("sessionPick") as HTMLSelectElement;
  pick.replaceChildren();
  for (const [id, v] of sessions) pick.append(new Option(v.mine ? `Your session (${id})` : v.label, id, false, id === current));
  for (const e of examples) {
    const id = e.file.replace(/^.*\/|\.jsonl$/g, "");
    if (!sessions.has(id)) pick.append(new Option(e.label, `file:${e.file}`));
  }
}

$("sessionPick").onchange = async () => {
  const v = ($("sessionPick") as HTMLSelectElement).value;
  if (v.startsWith("file:")) {
    const file = v.slice(5);
    const s = fromJsonl(await fetch(file).then((r) => r.text()));
    openModel(s, examples.find((e) => e.file === file)?.label ?? labelFor(s), false);
  } else {
    const e = sessions.get(v)!;
    openModel(e.s, e.label, e.mine);
  }
};

$("download").onclick = () => {
  const id = ($("sessionPick") as HTMLSelectElement).value;
  const s = sessions.get(id)?.s;
  if (!s) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([toJsonl(s)], { type: "application/jsonl" }));
  a.download = `session-${s.id}.jsonl`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$("again").onclick = () => startGame();
$("finish").onclick = () => finish();
$("start").onclick = () => startGame();
$("watch").onclick = async () => {
  await loaded;
  const ex = examples.filter((e) => e.file.includes("scripted"));
  if (!ex.length) return toast("No scripted sessions found.");
  const pick = ex[Math.floor(Math.random() * ex.length)];
  startGame(fromJsonl(await fetch(pick.file).then((r) => r.text())));
};
$("examples").onclick = async () => {
  await loaded;
  if (!examples.length) return;
  const e = examples[0];
  const s = fromJsonl(await fetch(e.file).then((r) => r.text()));
  openModel(s, e.label, false);
};
$("sideToggle").onclick = () => {
  const side = document.querySelector(".side")!;
  side.classList.toggle("collapsed");
  $("sideToggle").textContent = side.classList.contains("collapsed") ? "show" : "hide";
  scene?.resize();
};

// restore the last session of this tab (e.g. after a reload on the model page)
void loaded.then(() => {
  const want = params.get("model");
  if (want === "last") {
    try {
      const t = sessionStorage.getItem("opm-last");
      if (t) openModel(fromJsonl(t), "Your session", true);
    } catch {
      /* ignore */
    }
  } else if (want) {
    const e = examples.find((x) => x.file.includes(want));
    if (e) fetch(e.file).then((r) => r.text()).then((t) => openModel(fromJsonl(t), e.label, false));
  }
});

// test hooks (headless checks and video recording)
(window as any).__opm = {
  get session() {
    return session;
  },
  get pose() {
    return pose;
  },
  get clock() {
    return clock;
  },
  derive: () => derive(session),
  openClue: openClueAt,
  ask,
  finish,
  startGame,
  setPose: (x: number, z: number, yaw: number) => (pose = { x, z, yaw }),
};
