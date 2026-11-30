"""Explanation faithfulness: free vs constrained (grouped bars, min-max whiskers).
Run automatically by core/eval/run.ts as: python eval/plot.py OUT_DIR
"""
import csv
import os
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.ticker import PercentFormatter  # noqa: E402

out_dir = sys.argv[1]
rows = list(csv.DictReader(open(os.path.join(out_dir, "summary.csv"), newline="", encoding="utf8")))
by = {(r["condition"], r["metric"]): r for r in rows if r["mean"]}
conds = [c for c in ["free", "constrained"] if any(k[0] == c for k in by)]
groups = [("first_ok", "First draft:\nall numbers supported"), ("shown_ok", "Shown to player:\nall numbers supported"),
          ("llm_shown", "Shown text is\nmodel wording"), ("style_named", "Names the\npredicted style")]
LABEL = {"free": "Free: model writes from the feature table", "constrained": "Constrained: code fills numbers, model rewords, checked"}
COLOR = {"free": "#d99a3d", "constrained": "#2f9e72"}

fig, ax = plt.subplots(figsize=(7.2, 3.8), dpi=150)
bw = 0.38
for j, c in enumerate(conds):
    xs, ys, lo, hi = [], [], [], []
    for i, (m, _) in enumerate(groups):
        r = by.get((c, m))
        if not r:
            continue
        y = float(r["mean"])
        xs.append(i + (j - (len(conds) - 1) / 2) * bw)
        ys.append(y)
        lo.append(y - float(r["min"]))
        hi.append(float(r["max"]) - y)
    ax.bar(xs, ys, bw * 0.92, color=COLOR[c], label=LABEL[c])
    ax.errorbar(xs, ys, yerr=[lo, hi], fmt="none", ecolor="#333", elinewidth=0.8, capsize=2)
    for x, y, h in zip(xs, ys, hi):
        ax.text(x, y + h + 0.02, f"{y:.0%}", ha="center", va="bottom", fontsize=7)
ax.set_xticks(range(len(groups)), [g[1] for g in groups], fontsize=8)
ax.set_ylim(0, 1.12)
ax.yaxis.set_major_formatter(PercentFormatter(1.0))
ax.set_ylabel("Share of explanations")
r0 = next(iter(by.values()))
ax.set_title(f"Do the numbers in the explanation come from the features? ({r0['runs']} runs × 12 sessions)", loc="left", fontsize=9.5)
ax.grid(axis="y", color="#e6e8eb")
ax.set_axisbelow(True)
ax.spines[["top", "right"]].set_visible(False)
ax.legend(fontsize=7.5, frameon=False, loc="upper left", bbox_to_anchor=(0, -0.2))
fig.tight_layout()
fig.savefig(os.path.join(out_dir, "explain.png"))
print("wrote", os.path.join(out_dir, "explain.png"))
