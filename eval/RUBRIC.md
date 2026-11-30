# Eval rubric (written and committed before the first run)

Three checks. Cases, conditions, prompts and scoring are fixed by this commit. Changes after the first run go into a new version (`cases-v2.jsonl`) and are reported as such.

## 1. Style rules on scripted players (deterministic, `tools/sim-check.ts check`)

- Thresholds in `src/model/styles.json` were set by looking at scripted sessions with seeds 1–5 only (`tools/sim-check.ts tune`).
- Check: seeds 101–110, 10 sessions per policy, 40 in all. Metric: share of sessions whose predicted style is the one the policy was written to show, plus the confusion matrix.
- What it can show: the rules and the features are consistent with each other and robust to the simulator's noise. What it cannot show: that real players fall into these styles. The policies were written to exhibit one style each, so this is a consistency check, not a validation.

## 2. Question tags (`eval/cases.jsonl`, type `tag`)

- 30 visitor questions written by the author, 10 per tag, each with one expected tag:
  - **factual**: asks for a specific fact (date, name, number, what or where);
  - **explanatory**: asks why or how, or for reasons, causes, meaning or significance;
  - **chitchat**: greetings, thanks, reactions, small talk, or remarks that do not ask about the place ("Are you an AI?" counts as chitchat).
- Request: `tagRequest` from `src/llm.ts`, the same one the page sends.
- Metric `tag_acc`: 1 if the returned tag equals the expected tag.
- The request does not depend on the condition, so both conditions run it; the two results are a repeat measurement, not a comparison.

## 3. Explanations: do the numbers come from the features? (type `explain`)

- 12 scripted sessions: each policy with seeds 301, 302, 303 (not used for tuning). Features and the style prediction are computed by code; they are the same in both conditions.
- **free**: the model gets the full feature table and the style scores with every rule (`freeExplainRequest`) and writes the explanation itself. Its first draft is what the player would see.
- **constrained** (what the page does): code writes template sentences with the numbers filled in; the model may only reword them (`polishRequest`); every number in the result is checked against the template; one retry with the offending numbers named; if that also fails, the template itself is shown.
- Number check (`unsupportedNumbers` in `src/llm.ts`): every number in the text, as digits (`12`, `0.96`, `70%` → 70) or as a number word (two … twenty, thirty … ninety, hundred, twice, double, half, third(s), quarter(s)), must appear as a value in the text the model was given (free: feature table + score table; constrained: the template). "one" is not counted.
- Metrics per session:
  - `first_ok`: first draft passes the check;
  - `shown_ok`: what the player sees passes the check (constrained passes by construction, because of the fallback; reported so the guarantee is visible);
  - `llm_shown`: the text shown is model wording rather than the fallback template;
  - `style_named`: the text shown names the predicted style;
  - `bad_numbers`: number of unsupported numbers in the first draft.
- Known limits of the check: it compares values, not meaning. A correct number attached to the wrong feature passes; an ordinal like "your third clue" is counted as 3. Flagged drafts are listed in the results so they can be read.

## Fixed settings

- Model `deepseek-chat` (reported version recorded in `meta.json`), temperature 0, 3 runs per condition.
- Means over runs, range over runs where they differ.
