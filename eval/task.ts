/**
 * Eval task (eval/RUBRIC.md). Two kinds of case, both sent with exactly the page's requests (src/llm.ts).
 *
 * tag      one visitor question -> tagRequest -> compare with the expected tag
 *   tag_acc        1 if the tag matches
 *
 * explain  one scripted session (src/sim.ts, held-out seeds) -> features -> style prediction ->
 *   condition "free":        freeExplainRequest (the model writes the explanation from the feature table)
 *   condition "constrained": template filled by code -> polishRequest -> number check -> 1 retry -> else template
 *   first_ok       1 if the model's first draft has no number missing from what it was given
 *   shown_ok       1 if the text the player would see has no unsupported number
 *                  (free: the first draft is shown as is; constrained: after the check and fallback)
 *   llm_shown      1 if the text shown is model wording (constrained: 0 when it fell back to the template)
 *   style_named    1 if the text shown names the predicted style
 *   bad_numbers    count of unsupported numbers in the first draft
 * Tag cases score only tag_acc; explain cases score only the explain metrics.
 */
import type { ProviderId } from "../core/llm/types.ts";
import type { Ask, Case, Condition, EvalOutcome } from "../core/eval/run.ts";
import { derive } from "../src/features.ts";
import { explain, featureTable, freeExplainRequest, predictionTable, tagRequest, unsupportedNumbers } from "../src/llm.ts";
import { simulate, type Policy } from "../src/sim.ts";
import { predict, templateExplanation } from "../src/style.ts";

interface EvalCase extends Case {
  type: "tag" | "explain";
  question?: string;
  expected?: string;
  policy?: Policy;
  seed?: number;
}

const NUL = { tag_acc: null, first_ok: null, shown_ok: null, llm_shown: null, style_named: null, bad_numbers: null };

export async function evaluate(raw: Case, cond: Condition, ask: Ask): Promise<EvalOutcome> {
  const c = raw as EvalCase;
  const who = { provider: cond.provider as ProviderId, model: cond.model };

  if (c.type === "tag") {
    const r = await ask({ ...tagRequest(c.question!), ...who });
    if (r.error || !r.json) return { scores: NUL, error: r.error?.code ?? "no reply", answer: r.text };
    const tag = (r.json as { tag: string }).tag;
    return { scores: { ...NUL, tag_acc: tag === c.expected ? 1 : 0 }, answer: tag };
  }

  const s = simulate(c.policy!, c.seed!);
  const f = derive(s).features;
  const p = predict(f);
  const named = (t: string) => (t.toLowerCase().includes(p.top.style.name.toLowerCase()) ? 1 : 0);

  if (cond.explain === "free") {
    const req = freeExplainRequest(f, p);
    const r = await ask({ ...req, ...who });
    if (r.error || !r.json) return { scores: NUL, error: r.error?.code ?? "no reply", answer: r.text };
    const text = (r.json as { text: string }).text;
    const bad = unsupportedNumbers(text, `${featureTable(f)}\n${predictionTable(p)}`);
    const ok = bad.length ? 0 : 1;
    return {
      scores: { ...NUL, first_ok: ok, shown_ok: ok, llm_shown: 1, style_named: named(text), bad_numbers: bad.length },
      answer: JSON.stringify({ predicted: p.top.style.id, text, bad }),
    };
  }

  const tpl = templateExplanation(p, f);
  const e = await explain(tpl.text, (o) => ask({ ...o, ...who }) as never);
  const firstBad = e.rejected[0]?.bad ?? [];
  const failedOutright = e.source === "template" && e.rejected.length === 0; // call failed
  if (failedOutright) return { scores: NUL, error: "no reply", answer: "" };
  return {
    scores: {
      ...NUL,
      first_ok: e.rejected.length ? 0 : 1,
      shown_ok: unsupportedNumbers(e.text, tpl.text).length ? 0 : 1,
      llm_shown: e.source === "llm" ? 1 : 0,
      style_named: named(e.text),
      bad_numbers: firstBad.length,
    },
    answer: JSON.stringify({ predicted: p.top.style.id, text: e.text, source: e.source, rejected: e.rejected }),
  };
}
