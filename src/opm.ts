/**
 * The open player model, shown after a session:
 *   map      top-down trail coloured by time, stops sized by dwell, clues numbered in the order found
 *   timeline reading spans, questions (by tag), guide hints; a scrubber replays the trail
 *   model    style, confidence per style, worded explanation, the rules with observed values
 *   verdict  agree / disagree; on disagree the player picks their own style and may say why
 */
import { derive, type Derived, type Features } from "./features.ts";
import type { Explained } from "./llm.ts";
import type { Session, Tag } from "./session.ts";
import { FEATURE_LABEL, STYLES, fmt, predict, templateExplanation, type Prediction } from "./style.ts";
import { CLUES, HALL, OBSTACLES } from "./world.ts";

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};

/** Time colour: viridis-like ramp from early (purple) to late (yellow). */
const RAMP = ["#440154", "#3b528b", "#21908d", "#5dc963", "#fde725"];
function timeColour(u: number): string {
  const x = Math.min(0.9999, Math.max(0, u)) * (RAMP.length - 1);
  const i = Math.floor(x), f = x - i;
  const a = RAMP[i].match(/\w\w/g)!.map((v) => parseInt(v, 16)), b = RAMP[i + 1].match(/\w\w/g)!.map((v) => parseInt(v, 16));
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(",")})`;
}
const TAG_COLOUR: Record<Tag, string> = { factual: "#3b6fd8", explanatory: "#c2410c", chitchat: "#8b95a5" };
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

export interface OpmOptions {
  /** Label shown above the map, e.g. "Your session" or "Scripted example (Wanderer policy)". */
  label: string;
  explain(templateText: string): Promise<Explained>;
  /** Called when the player agrees or disagrees; the page logs it into the session. */
  onVerdict?(v: { model: string; player: string; agree: boolean; reason: string }): void;
  /** A verdict already given (when re-opening a saved session). */
  verdict?: { model: string; player: string; agree: boolean; reason: string } | null;
}

export function renderOPM(root: HTMLElement, s: Session, o: OpmOptions) {
  const d = derive(s);
  const p = predict(d.features);
  const end = Math.max(d.features.duration_s, 1);
  root.replaceChildren();

  // ---------- map ----------
  const canvas = h("canvas", { class: "opm-map", "aria-label": "Top-down map of your path" }) as HTMLCanvasElement;
  const scrub = h("input", { type: "range", min: "0", max: String(end), step: "0.2", value: String(end), "aria-label": "Replay time" }) as HTMLInputElement;
  const playBtn = h("button", { class: "uk-btn secondary small", type: "button" }, "▶ Replay");
  const clock = h("span", { class: "uk-muted mono" }, `${mmss(end)} / ${mmss(end)}`);
  const timeline = h("div", { class: "opm-timeline" });
  const legend = h(
    "div",
    { class: "opm-legend" },
    h("span", { class: "ramp" }),
    h("span", {}, "start → end"),
    h("span", { class: "dot stop" }),
    h("span", {}, "stop (size = time)"),
    h("span", { class: "dot cluedot" }, "3"),
    h("span", {}, "clue, in order found"),
    h("span", { class: "dot unfound" }),
    h("span", {}, "not found"),
  );
  const mapCard = h(
    "section",
    { class: "uk-card opm-card" },
    h("h3", {}, "Where you went"),
    h("div", { class: "opm-label uk-muted" }, o.label),
    canvas,
    legend,
    h("h3", {}, "When"),
    timeline,
    h("div", { class: "opm-scrub" }, playBtn, scrub, clock),
  );

  // ---------- model ----------
  const modelCard = h("section", { class: "uk-card opm-card" });
  renderModel(modelCard, d, p, o);

  // ---------- features ----------
  const feats = h("details", { class: "uk-card opm-feats" }, h("summary", {}, "All measured features"));
  const tbl = h("table", { class: "opm-table" });
  for (const k of Object.keys(FEATURE_LABEL) as (keyof Features)[]) tbl.append(h("tr", {}, h("td", {}, FEATURE_LABEL[k]), h("td", { class: "mono" }, fmt(k, d.features[k]))));
  feats.append(tbl);

  root.append(h("div", { class: "opm-grid" }, h("div", { class: "opm-col" }, mapCard, feats), h("div", { class: "opm-col" }, modelCard)));

  // ---------- drawing ----------
  const draw = (tCut: number) => drawMap(canvas, s, d, tCut, end);
  drawTimeline(timeline, s, d, end, (t) => {
    scrub.value = String(t);
    scrub.dispatchEvent(new Event("input"));
  });
  scrub.oninput = () => {
    const t = parseFloat(scrub.value);
    clock.textContent = `${mmss(t)} / ${mmss(end)}`;
    timeline.style.setProperty("--cut", `${(t / end) * 100}%`);
    draw(t);
  };
  let anim = 0;
  playBtn.onclick = () => {
    cancelAnimationFrame(anim);
    const t0 = performance.now();
    const dur = Math.min(12000, end * 1000);
    const stepF = () => {
      const u = Math.min(1, (performance.now() - t0) / dur);
      scrub.value = String(u * end);
      scrub.dispatchEvent(new Event("input"));
      if (u < 1) anim = requestAnimationFrame(stepF);
    };
    stepF();
  };
  new ResizeObserver(() => draw(parseFloat(scrub.value))).observe(canvas);
  draw(end);
  return { prediction: p, derived: d };
}

function renderModel(card: HTMLElement, d: Derived, p: Prediction, o: OpmOptions) {
  const top = p.top;
  if (d.features.duration_s < 60) {
    card.append(
      h("h3", {}, "How the model reads your visit"),
      h("div", { class: "opm-style" }, "Not enough play yet"),
      h("p", {}, `The model needs at least a minute of play to say anything; this session lasted ${Math.round(d.features.duration_s)} seconds. Your path and timeline are still shown.`),
    );
    return;
  }
  card.append(
    h("h3", {}, "How the model reads your visit"),
    h("div", { class: "opm-style" }, top.style.name),
    h("div", { class: "uk-muted" }, `someone who ${top.style.blurb}`),
  );
  const bars = h("div", { class: "opm-bars" });
  for (const r of p.ranked) {
    const pct = Math.round(r.confidence * 100);
    bars.append(
      h("div", { class: `bar-row${r === top ? " top" : ""}` },
        h("span", {}, r.style.name),
        h("span", { class: "bar" }, h("span", { class: "fill", style: `width:${pct}%` })),
        h("span", { class: "mono" }, `${pct}%`)),
    );
  }
  card.append(bars);

  const tpl = templateExplanation(p, d.features);
  const why = h("p", { class: "opm-why pending" }, tpl.text);
  const whyNote = h("div", { class: "uk-muted small" }, "Wording…");
  const tplBox = h("details", { class: "opm-tpl small" }, h("summary", {}, "Template it was worded from"), h("p", {}, tpl.text));
  card.append(h("h4", {}, "Why"), why, whyNote);
  if (d.features.duration_s < 120 || d.features.clues_found < 3)
    card.append(h("div", { class: "opm-short" }, "Short session: the model has little to go on, so treat this read as a rough first guess."));
  o.explain(tpl.text).then((e) => {
    why.textContent = e.text;
    why.classList.remove("pending");
    whyNote.textContent =
      e.source === "llm"
        ? `Worded by a language model from a template filled in by code; every number was checked against it${e.rejected.length ? ` (${e.rejected.length} draft rejected for an unsupported number)` : ""}.`
        : "Template wording: numbers and sentences come straight from the rules.";
    if (e.source === "llm") whyNote.after(tplBox);
  });

  // the rules, visible
  const rules = h("details", { class: "opm-rules", open: "" }, h("summary", {}, "The rules behind it"));
  for (const sc of p.ranked) {
    const sec = h("div", { class: "rule-style" }, h("strong", {}, `${sc.style.name} · score ${sc.score.toFixed(2)}`));
    const ul = h("ul", {});
    for (const r of sc.rules) {
      const ok = r.applies && r.sat >= 0.5;
      ul.append(
        h("li", { class: !r.applies ? "na" : ok ? "ok" : "no" },
          h("span", { class: "mark" }, !r.applies ? "–" : ok ? "✓" : "✗"),
          `${FEATURE_LABEL[r.feature]} ${r.op} ${fmt(r.feature, r.value)} `,
          h("span", { class: "uk-muted" }, r.applies ? `(you: ${fmt(r.feature, r.observed)}, weight ${r.weight})` : "(not enough data yet: needs 3 clues or 2 questions)")),
      );
    }
    sec.append(ul);
    rules.append(sec);
  }
  rules.append(h("div", { class: "uk-muted small" }, "Heuristic labels defined for this prototype, not a validated taxonomy. Thresholds live in src/model/styles.json."));
  card.append(rules);

  // verdict
  const verdict = h("div", { class: "opm-verdict" });
  card.append(h("h4", {}, "Does this match how you explored?"), verdict);
  const show = (v: { model: string; player: string; agree: boolean; reason: string }) => {
    verdict.replaceChildren(
      h("div", { class: `verdict-line ${v.agree ? "agree" : "disagree"}` },
        v.agree ? `You agreed: ${v.model}.` : `The model thinks ${v.model}. You think ${v.player}.`),
      ...(v.reason ? [h("div", { class: "uk-muted" }, `Your reason: “${v.reason}”`)] : []),
      h("div", { class: "uk-muted small" }, o.onVerdict ? "Saved in your session log." : "Example session: your answer is shown here but not saved."),
    );
  };
  if (o.verdict) return show(o.verdict);
  const agree = h("button", { class: "uk-btn", type: "button" }, "Agree");
  const disagree = h("button", { class: "uk-btn secondary", type: "button" }, "Disagree");
  verdict.append(h("div", { class: "row" }, agree, disagree));
  agree.onclick = () => {
    const v = { model: top.style.name, player: top.style.name, agree: true, reason: "" };
    o.onVerdict?.(v);
    show(v);
  };
  disagree.onclick = () => {
    const form = h("form", { class: "contest" });
    const opts = h("div", { class: "contest-opts" });
    for (const st of [...STYLES.filter((x) => x.id !== top.style.id).map((x) => x.name), "None of these"]) {
      opts.append(h("label", {}, h("input", { type: "radio", name: "style", value: st }), ` ${st}`));
    }
    const reason = h("input", { class: "uk-input", placeholder: "Optional: why? e.g. “I was following the hints, not wandering”", maxlength: "200" }) as HTMLInputElement;
    const submit = h("button", { class: "uk-btn", type: "submit" }, "Save my view");
    form.append(h("div", { class: "uk-muted" }, "Which describes you better?"), opts, reason, submit);
    form.onsubmit = (e) => {
      e.preventDefault();
      const pick = (form.querySelector("input[name=style]:checked") as HTMLInputElement | null)?.value;
      if (!pick) return;
      const v = { model: top.style.name, player: pick, agree: false, reason: reason.value.trim() };
      o.onVerdict?.(v);
      show(v);
    };
    verdict.replaceChildren(form);
  };
}

function drawMap(canvas: HTMLCanvasElement, s: Session, d: Derived, tCut: number, end: number) {
  const W = canvas.clientWidth || 600;
  const pad = 10;
  const L = HALL.x1 - HALL.x0, D = HALL.z1 - HALL.z0;
  const k = (W - 2 * pad) / L;
  const H = Math.round(D * k + 2 * pad);
  const dpr = Math.min(devicePixelRatio, 2);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.height = `${H}px`;
  const g = canvas.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  // the map is drawn with the entrance on the left and z = +6 (right-hand side when walking in) at the bottom
  const X = (x: number) => pad + (x - HALL.x0) * k;
  const Y = (z: number) => pad + (z - HALL.z0) * k;
  const css = getComputedStyle(canvas);
  g.fillStyle = css.getPropertyValue("--map-floor") || "#efe7da";
  g.fillRect(X(HALL.x0), Y(HALL.z0), L * k, D * k);
  g.fillStyle = css.getPropertyValue("--map-stack") || "#8a6a4a";
  for (const b of OBSTACLES) g.fillRect(X(b.x0), Y(b.z0), (b.x1 - b.x0) * k, (b.z1 - b.z0) * k);
  g.font = `${Math.max(9, k * 0.9)}px system-ui`;
  g.fillStyle = css.getPropertyValue("--muted") || "#6b7280";
  g.fillText("entrance", X(0.3), Y(HALL.z1) - 3);

  // trail
  const P = s.samples;
  g.lineWidth = Math.max(1.5, k * 0.18);
  g.lineCap = "round";
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i];
    g.strokeStyle = timeColour(b.t / end);
    g.globalAlpha = b.t <= tCut ? 0.9 : 0.08;
    g.beginPath();
    g.moveTo(X(a.x), Y(a.z));
    g.lineTo(X(b.x), Y(b.z));
    g.stroke();
  }
  g.globalAlpha = 1;
  // stops
  for (const st of d.stops) {
    if (st.t0 > tCut) continue;
    const r = Math.min(k * 2.2, k * 0.35 * Math.sqrt(Math.min(st.t1, tCut) - st.t0));
    g.fillStyle = timeColour(st.t0 / end);
    g.globalAlpha = 0.35;
    g.beginPath();
    g.arc(X(st.x), Y(st.z), r, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  // clues
  const order = new Map(d.found.map((f, i) => [f.clue, { n: i + 1, t: f.t }]));
  for (const c of CLUES) {
    const f = order.get(c.id);
    const on = f && f.t <= tCut;
    const r = Math.max(7, k * 0.6);
    g.beginPath();
    g.arc(X(c.x), Y(c.z), r, 0, Math.PI * 2);
    if (on) {
      g.fillStyle = "#1c1f24";
      g.fill();
      g.fillStyle = "#fff";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `600 ${Math.round(r * 1.1)}px system-ui`;
      g.fillText(String(f!.n), X(c.x), Y(c.z) + 0.5);
      g.textAlign = "start";
      g.textBaseline = "alphabetic";
    } else {
      g.strokeStyle = "#1c1f24";
      g.lineWidth = 1.5;
      g.setLineDash([2, 2]);
      g.stroke();
      g.setLineDash([]);
    }
  }
  // current position
  const cur = P.filter((q) => q.t <= tCut).at(-1);
  if (cur && tCut < end - 0.1) {
    g.fillStyle = "#c2410c";
    g.beginPath();
    g.arc(X(cur.x), Y(cur.z), Math.max(4, k * 0.4), 0, Math.PI * 2);
    g.fill();
  }
}

function drawTimeline(root: HTMLElement, s: Session, d: Derived, end: number, seek: (t: number) => void) {
  root.replaceChildren();
  const pct = (t: number) => `${(t / end) * 100}%`;
  const lanes = { reading: h("div", { class: "lane" }), asking: h("div", { class: "lane" }), hints: h("div", { class: "lane" }) };
  const order = new Map(d.found.map((f, i) => [f.clue, i + 1]));
  const open = new Map<number, number>();
  for (const e of s.events) {
    if (e.type === "clue_open") open.set(e.clue, e.t);
    else if (e.type === "clue_close" && open.has(e.clue)) {
      const t0 = open.get(e.clue)!;
      open.delete(e.clue);
      const c = CLUES.find((x) => x.id === e.clue)!;
      const span = h("button", { class: "span", type: "button", style: `left:${pct(t0)};width:max(4px,${pct(e.t - t0)})`, title: `${c.title}: read ${Math.round(e.t - t0)} s at ${mmss(t0)}` }, String(order.get(e.clue) ?? ""));
      span.onclick = () => seek(t0);
      lanes.reading.append(span);
    } else if (e.type === "ask") {
      const b = h("button", { class: "pip", type: "button", style: `left:${pct(e.t)};background:${e.tag ? TAG_COLOUR[e.tag] : "#999"}`, title: `${mmss(e.t)} “${e.text}” (${e.tag ?? "untagged"})` });
      b.onclick = () => seek(e.t);
      lanes.asking.append(b);
    } else if (e.type === "guide_hint") {
      const b = h("button", { class: "pip hint", type: "button", style: `left:${pct(e.t)}`, title: `${mmss(e.t)} guide hint (${e.style}): ${e.text}` });
      b.onclick = () => seek(e.t);
      lanes.hints.append(b);
    }
  }
  const row = (name: string, lane: HTMLElement) => h("div", { class: "tl-row" }, h("span", { class: "tl-name" }, name), lane);
  const axis = h("div", { class: "lane axis" });
  for (let t = 0; t <= end; t += end > 600 ? 120 : 60) axis.append(h("span", { style: `left:${pct(t)}` }, mmss(t)));
  root.append(
    row("Reading", lanes.reading),
    row("Asking", lanes.asking),
    row("Guide hints", lanes.hints),
    row("", axis),
    h("div", { class: "tl-key uk-muted small" },
      h("span", { class: "pip-key", style: `background:${TAG_COLOUR.factual}` }), " factual ",
      h("span", { class: "pip-key", style: `background:${TAG_COLOUR.explanatory}` }), " why / how ",
      h("span", { class: "pip-key", style: `background:${TAG_COLOUR.chitchat}` }), " chit-chat"),
  );
}
