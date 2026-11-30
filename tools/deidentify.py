"""De-identify local play sessions before they go into the public repo.

    python tools/deidentify.py playtests-raw/abc123.jsonl [more.jsonl ...] [--label "Author, session 1"]

For each raw session (saved by the dev server in playtests-raw/, gitignored):
  - gives it a new random id (the raw id is not kept),
  - keeps only relative times (the log never stores dates; this is checked),
  - prints every typed question so you can check for names or other personal details;
    questions containing any word listed with --redact are replaced by "[removed]",
  - writes public/sessions/play-<id>.jsonl and adds it to public/sessions/index.json.
"""
import argparse
import json
import os
import re
import secrets

ap = argparse.ArgumentParser()
ap.add_argument("files", nargs="+")
ap.add_argument("--label", default=None, help="label shown in the session picker (default: Playtest session <id>)")
ap.add_argument("--redact", nargs="*", default=[], help="words; questions containing them are replaced")
a = ap.parse_args()

DATE = re.compile(r"\b(19|20)\d\d-\d\d-\d\d|\bT\d\d:\d\d")
idx_path = "public/sessions/index.json"
index = json.load(open(idx_path, encoding="utf8")) if os.path.exists(idx_path) else []

for path in a.files:
    new_id = secrets.token_hex(3)
    out = []
    for line in open(path, encoding="utf8"):
        if not line.strip():
            continue
        o = json.loads(line)
        if o["kind"] == "session":
            o = {"kind": "session", "id": new_id, "version": o.get("version", 1), "world": o.get("world"), "source": "player"}
        elif o["kind"] == "event" and o.get("type") == "ask":
            if any(w.lower() in o["text"].lower() for w in a.redact):
                o["text"] = "[removed]"
            print(f"  question at {o['t']:.0f}s: {o['text']}")
        elif o["kind"] == "event" and o.get("type") == "verdict" and o.get("reason"):
            print(f"  verdict reason: {o['reason']}")
        text = json.dumps(o)
        assert not DATE.search(text), f"date-like string in {path}: {text[:120]}"
        out.append(text)
    dest = f"sessions/play-{new_id}.jsonl"
    open(f"public/{dest}", "w", encoding="utf8").write("\n".join(out) + "\n")
    index.insert(0, {"file": dest, "label": a.label or f"Playtest session {new_id}"})
    print(f"{path} -> public/{dest}")

json.dump(index, open(idx_path, "w", encoding="utf8"), indent=1)
open(idx_path, "a", encoding="utf8").write("\n")
