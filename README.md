# Open Player Model: The Long Room

A short browser exploration game set in a simplified model of a historic library. It logs how you move, read and ask, infers your exploration style with readable rules, and then **opens that model to you**: your path over time, the evidence, the rules themselves, and a way to say the model is wrong.

**[Play it online](https://huhu32321.github.io/open-player-heritage/)** (about 10 minutes; the guide answers its suggested questions from recordings online; no key needed. "Watch a scripted player" and "See example models" show the model view without playing.)

**[Watch the 1.5-minute video](https://youtu.be/8AtHN4xNNss)** (narrated walkthrough of the demo and the main result).

![A scripted player explores the Long Room at 8x, then its open player model](docs/demo.gif)

## Why

Player models usually stay hidden inside the game (Yannakakis et al., 2013). Open learner and open player models instead show the model to the person it describes, so they can reflect on their own process and contest it (Bull & Kay, 2016; Zhu & Seif El-Nasr, 2021). This prototype asks a narrow version of that question for cultural-heritage exploration: **can a model built only from movement, reading and question logs say something a visitor recognises about how they explored, and what does it take to explain it without inventing evidence?**

## What the player sees afterwards

![The open player model for a scripted Story Follower session](docs/opm.png)

- **Where you went**: a top-down map, trail coloured by time, stops sized by how long you stood, clues numbered in the order you found them. A scrubber and a replay button walk through the session.
- **When**: reading spans, questions coloured by type (factual, why/how, chit-chat), and the guide's adaptive hints.
- **How the model reads you**: one of four styles with a confidence for each, a short explanation, and every rule with its threshold and your value.
- **Contest it**: *Agree* or *Disagree*; on disagree you pick the style you think fits and can say why. The page then shows "The model thinks X. You think Y.", and both go into your log.

The four styles (Systematic Scanner, Story Follower, Wanderer, Question-Driven) are **heuristic labels defined for this prototype, not a validated taxonomy**. The rules are readable thresholds in [`src/model/styles.json`](src/model/styles.json), for example *"floor covered in the first 3 minutes > 30%"* for the Systematic Scanner.

## Result

Three checks, fixed in [`eval/RUBRIC.md`](eval/RUBRIC.md) before the first run.

**1. Do the numbers in an explanation come from the player's data?** 12 scripted sessions (3 per style, seeds not used for tuning), 3 runs per condition, `deepseek-chat` (reported as `deepseek-flash`), temperature 0.

![Explanation faithfulness, free vs constrained](docs/explain.png)

| How the explanation is written | First draft: every number supported | Shown to the player: every number supported | Unsupported numbers per draft | Names the predicted style |
|---|---|---|---|---|
| **Free**: the model gets the full feature table and the rule results and writes it | 0.78 (0.75–0.83) | 0.78 | 0.22 | 1.00 |
| **Constrained**: code writes the sentences and numbers, the model only rewords, every number is checked | **1.00** | **1.00** | **0** | 1.00 |

- Every unsupported number in the free drafts came from the three Question-Driven sessions: the model converted the session length into minutes ("in about 6.7 minutes", "just under four minutes") or rounded a share ("nearly half" for 44%). These are arithmetic rather than inventions, but the player cannot check them against anything on the page.
- The free drafts also added claims the number check cannot see, for example that "short reading times kept Story Follower low" (the rule that kept it low was clue order, not reading time).
- In the constrained pipeline no draft needed the retry or the template fallback.

**2. Question tags.** 30 visitor questions (10 factual, 10 why/how, 10 chit-chat): **30 / 30 correct in all 6 runs**. The set is small and was written by the author, so it mostly shows the tag prompt is unambiguous on clear cases.

**3. Style rules on scripted players** (deterministic). Thresholds were set by looking at seeds 1–5 only; on held-out seeds 101–110 the predicted style matched the policy in **40 / 40** sessions. The policies were written to show one style each, so this checks that rules and features agree, not that real players fall into these styles. Among the 12 explanation sessions above (seeds 301–303), one scripted Wanderer was read as a Story Follower (11 / 12).

**The live model lags.** The guide adapts to the model computed from the log so far. Re-running it every 30 s on the held-out sessions ([`tools/live-trace.ts`](tools/live-trace.ts)):

| Scripted policy | Live guess after 2 min | Median time until the live guess stays on the final style |
|---|---|---|
| Systematic Scanner | 10 / 10 right | from the start |
| Story Follower | 10 / 10 | from the start (max 1.5 min) |
| Question-Driven | 10 / 10 | from the start (max 1 min) |
| Wanderer | 3 / 10 (5 read as Scanner) | 3.5 min (max 5.5 min) |

Wandering needs evidence that only builds up over time (turn-backs, returns), while "rarely turned back" holds for everyone in the first minutes. The guide therefore gives no adaptive hints in the first 2 minutes or below 50 % confidence.

After the eval run, the wording of two rule sentences was changed for grammar ("you turned back along the hall only 0 times" → "you rarely turned back along the hall (0 times)"); thresholds, numbers and prompts are unchanged.

**The author's own sessions.** Four sessions played by the author, each in a deliberate style: Scanner, Story Follower and Question-Driven were all read as intended (the first three are in the online examples). The fourth exposed a blind spot: a session with five off-topic chit-chat questions and no clue read at all was also labelled Question-Driven, because the rule counts questions per minute and ignores their tag. The author clicked Agree without noticing the mismatch. In that session the author had not known what to do on entering, saw only that the guide could be asked, and typed a few idle questions; the model turned that uncertainty into a confident "Question-Driven". Opening the model to the player is not enough on its own: players also need a reason to push back, and a label for "I was lost" to push back with. (That session is not published: its questions were off-topic and partly not in English.)

Limits: no data from real players yet beyond the author's own sessions; the scripted players were written by the author to show one style each; one model; question set written by the author; no user study.

## Run it

```bash
npm install
cp .env.example .env     # LLM_PROVIDER=deepseek + DEEPSEEK_API_KEY (any provider in core/llm works)
npm run proxy            # terminal 1: key stays in this local proxy
npm run dev              # terminal 2: http://localhost:5176
```

- W A S D or arrows to move, drag to look, click the floor to walk there, click a glowing marker to read it.
- Locally the guide answers anything and the explanation is worded live. Each finished session is also saved to `playtests-raw/` (gitignored); `python tools/deidentify.py playtests-raw/<id>.jsonl` gives it a new random id, prints every typed question for review and adds it to the online examples.
- `?mode=replay` is the online version, `&demo=1` the screen-recording layout with captions, `?model=scripted-wanderer` opens a model page directly.
- Checks: `npx tsx tools/sim-check.ts check` (style rules on scripted players), `npx tsx tools/live-trace.ts` (live model over time), `npm run eval` (tags and explanations, ≈ 15 min).

## How it works

```
play ──► log at 5 Hz: position, heading; events: clue open/close, question (+ tag), guide hint, verdict   (src/session.ts)
     ──► features: coverage, coverage in first 3 min, turn-backs, returns, stops, clue order vs hall and vs story,
                   reading time, questions per minute, share of why/how questions                           (src/features.ts)
     ──► style rules with soft thresholds ──► scores, confidence, which rules held                           (src/style.ts)
     ──► template sentences, numbers filled by code ──► LLM rewords ──► every number checked ──► else template (src/llm.ts)
     ──► open player model view: map, timeline, rules, agree / disagree                                     (src/opm.ts)
during play: the same model on the log so far picks the guide's hint policy (src/adapt.ts)
```

| Path | What |
|---|---|
| `src/world.ts` | the hall, stacks, clues and their story thread, collision |
| `src/scene3d.ts` | low-poly three.js scene |
| `src/session.ts` | log format (JSONL, relative times only, random id) |
| `src/features.ts` | features from a log, or from its first *t* seconds |
| `src/style.ts`, `src/model/styles.json` | the rules, scoring, template explanation |
| `src/llm.ts` | guide, question tagger, rewording, number check (shared with the eval) |
| `src/adapt.ts` | adaptive hints from the live model |
| `src/opm.ts` | the open player model view |
| `src/sim.ts` | scripted players for checks and examples |
| `eval/` | rubric, cases, task, plot, results of the deterministic checks |

## Limits and next questions

- **Does contesting change anything?** Here a disagreement is only recorded. Should it update the model, the rules, or the guide's behaviour, and how would a player know it did?
- **When is a live model fair to act on?** The scripted Wanderer is read as a Systematic Scanner for the first few minutes. How much evidence should an adaptive system wait for, and should it say how sure it is when it adapts?
- **Explanations that cannot invent evidence.** Fixing numbers in code and checking the wording keeps numbers honest, but not claims ("you kept a steady pace"). What does a checkable explanation of a player model look like beyond numbers?
- **Process, not just style.** A single label hides how someone's exploration changed over the session. Process-mining views of the event sequence may support reflection better than a category.
- **Real players.** The rules were tuned on scripted players. Do real visitors recognise themselves, and do the styles hold up with more people and other heritage spaces?

## Credits

- Clue texts summarise public information about the Old Library and the Long Room at Trinity College Dublin. The 3D model is a simplified stand-in built from boxes, not a scan or a reproduction.
- Yannakakis, G. N., Spronck, P., Loiacono, D., & André, E. (2013). Player Modeling. *Dagstuhl Follow-Ups*, 6.
- Bull, S., & Kay, J. (2016). SMILI☺: A framework for interfaces to learning data in open learner models, learning analytics and related fields. *International Journal of Artificial Intelligence in Education*, 26(1).
- Zhu, J., & Seif El-Nasr, M. (2021). *Open Player Modeling: Empowering Players through Data Transparency.* arXiv:2110.05810.
- [three.js](https://threejs.org) (MIT).

## License

MIT, see [LICENSE](LICENSE).
