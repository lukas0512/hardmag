#!/usr/bin/env python3
"""The storyteller voice of the reels (called by src/voice.ts, never by hand).

Chatterbox (Resemble AI, MIT licence): an open speech model with a dial for how much feeling goes into a
line ("exaggeration"). Kokoro, the first voice we used, reads clearly but always in the same even tone;
this one can sound like somebody who can't wait to tell you. It runs on this machine or on the GitHub
runner: no account, no key, nothing to pay per reel. The voice is the model's own built-in one, nobody's
real voice is cloned, and every clip keeps the model's inaudible "made by AI" watermark.

A model that acts can also fluff a line (skip a word, repeat one, trail off into noise). So every clip is
listened to before it is used: a speech recogniser writes down what was said and the words are compared
with the script. A clip that does not match is recorded again, up to `tries` times; if no take passes, the
job fails and voice.ts falls back to the plain voice for the whole reel.

stdin:  {"lines": [{"text", "out", "feel", "cfg"}], "tries": 3, "min_score": 0.9, "check": true}
stdout: one line "RESULT [...]" with, per line: file, secs, score (0-1), heard, tries
"""
import json
import os
import re
import sys
import difflib

NUMBERISH = set(
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
    "seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million "
    "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth nineteenth twentieth and a an the".split()
)


def tokens(text: str) -> list[str]:
    """Words as the ear tells them apart: no case, no punctuation, and no numbers or articles (a recogniser
    writes "80" where the script says "eighty", "DJ" where it says "D J")."""
    text = text.lower().replace("’", "'")
    text = re.sub(r"\b([a-z]) (?=[a-z]\b)", r"\1", text)  # "d j" -> "dj", "p t" -> "pt"
    words = re.findall(r"[a-z0-9']+", text)
    return [w.replace("'", "") for w in words if not any(c.isdigit() for c in w) and w not in NUMBERISH]


def score(script: str, heard: str) -> float:
    # Letter by letter over the run of words: "dancefloor" and "dance floor", "organisers" and "organizers",
    # "Gou" and "Go" are the same thing said, while a dropped or repeated word still costs its whole length.
    a, b = "".join(tokens(script)), "".join(tokens(heard))
    if not a:
        return 1.0
    return difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()


def main() -> None:
    job = json.load(sys.stdin)
    import torch
    import torchaudio
    from chatterbox.tts import ChatterboxTTS

    import contextlib
    import time

    t0 = time.time()
    with contextlib.redirect_stdout(sys.stderr):  # the model's own chatter must not end up in our result line
        model = ChatterboxTTS.from_pretrained(device=job.get("device", "cpu"))
    print(f"  [voice] storyteller voice ready in {time.time() - t0:.0f} s", file=sys.stderr, flush=True)
    ears = None
    if job.get("check", True):
        from faster_whisper import WhisperModel

        ears = WhisperModel("small", device="cpu", compute_type="int8")

    out = []
    for i, line in enumerate(job["lines"]):
        text = line["text"]
        n = max(1, len(text.split()))
        best = None
        for attempt in range(int(job.get("tries", 3))):
            torch.manual_seed(int(job.get("seed", 7)) + 101 * attempt + i)
            t1 = time.time()
            wav = model.generate(text, exaggeration=float(line.get("feel", 0.7)), cfg_weight=float(line.get("cfg", 0.4)), temperature=float(job.get("temperature", 0.8)))
            path = f"{line['out']}.take{attempt}.wav"
            torchaudio.save(path, wav, model.sr)
            secs = wav.shape[-1] / model.sr
            heard, ok = "", 1.0
            if ears is not None:
                segments, _ = ears.transcribe(path, language="en", beam_size=3, vad_filter=False)
                heard = " ".join(s.text.strip() for s in segments)
                ok = score(text, heard)
            # A take that runs far too long or far too short has trailed off or swallowed words, whatever was heard.
            if not (n / 5.5 <= secs <= n / 1.5 + 1.0):
                ok = min(ok, 0.5)
            take = {"file": path, "secs": round(secs, 3), "score": round(ok, 3), "heard": heard, "tries": attempt + 1}
            print(f"  [voice] line {i + 1} take {attempt + 1}: {secs:.1f} s of speech in {time.time() - t1:.0f} s, match {ok:.2f}", file=sys.stderr, flush=True)
            if best is None or take["score"] > best["score"]:
                best = take
            if ok >= float(job.get("min_score", 0.9)):
                break
        for attempt in range(int(job.get("tries", 3))):
            path = f"{line['out']}.take{attempt}.wav"
            if path == best["file"]:
                os.replace(path, line["out"])
            elif os.path.exists(path):
                os.remove(path)
        best["file"] = line["out"]
        best["tries"] = attempt + 1 if best["score"] < float(job.get("min_score", 0.9)) else best["tries"]
        out.append(best)
    print("RESULT " + json.dumps(out), flush=True)


if __name__ == "__main__":
    main()
