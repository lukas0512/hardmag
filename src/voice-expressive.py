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

Passing is not enough: the model says the same line flat one time and alive the next. So each line is recorded at
least `takes` times, and among the takes that match the script the best told one is kept (see `telling`).

stdin:  {"lines": [{"text", "out", "feel", "cfg"}], "tries": 3, "takes": 2, "min_score": 0.9, "check": true}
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


def names_of(script: str) -> set[str]:
    """The proper names of a line: capitalised words, except a plain word that opens a sentence."""
    words = re.findall(r"[^\s]+", script)
    out = set()
    for i, w in enumerate(words):
        opens = i == 0 or words[i - 1][-1] in ".!?:"
        nxt = words[i + 1] if i + 1 < len(words) else ""
        if w[:1].isupper() and (not opens or nxt[:1].isupper()):
            out.update(tokens(w))
    return out


def fair(script: str, heard: str) -> bool:
    """True when all that does not match is how the recogniser spelled a name. It writes "Kojicice" for Kosice and "too
    many DJs top looks Brazil's Bill" for 2manydjs and Lux Fragil: good takes were thrown away and two reels of 29 and 30
    December 2026 went out in the plain voice. Every ordinary word must be there, no name may be skipped, and nothing
    may be repeated or added (a name with a figure in it, like 2manydjs, is allowed its few extra words)."""
    names, a, b = names_of(script), tokens(script), tokens(re.sub(r"\b[IVXLC]{2,}\b", " ", heard))
    alike = lambda x, y: difflib.SequenceMatcher(None, x, y).ratio() >= 0.6
    extra = 0
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal":
            continue
        got, mine = b[j1:j2], [w for w in a[i1:i2] if w in names]
        for w in a[i1:i2]:
            if w in names:
                continue
            hit = next((g for g in got if alike(w, g)), None)
            if hit is None:
                return False
            got.remove(hit)
        if mine and len("".join(got)) < 0.4 * len("".join(mine)):
            return False
        extra += max(0, len(got) - 2 * len(mine))
    return extra <= (3 if re.search(r"\b\d+[A-Za-z]", script) else 0)


def telling(wav, rate: int, words: int) -> tuple[float, dict]:
    """How well a take is told, 0 to 1: the pitch moves like a person's (8 to 16 semitones; under 6 is reading, over 20
    is a voice breaking), the pace is easy to follow (2.6 to 3.2 words a second), and it does not stop dead mid-line."""
    import numpy as np
    import librosa

    y, _ = librosa.effects.trim(wav, top_db=35)
    y = librosa.resample(y, orig_sr=rate, target_sr=16000)
    secs = max(0.3, len(y) / 16000)
    f0 = librosa.yin(y, fmin=70, fmax=400, sr=16000, frame_length=1024, hop_length=256)
    rms = librosa.feature.rms(y=y, frame_length=1024, hop_length=256)[0][: len(f0)]
    flat = librosa.feature.spectral_flatness(y=y, n_fft=1024, hop_length=256)[0][: len(f0)]
    f0 = f0[: len(rms)]
    voiced = f0[(rms > 0.25 * rms.max()) & (flat < 0.1) & (f0 > 75) & (f0 < 390)]
    move = float(12 * np.log2(np.percentile(voiced, 90) / np.percentile(voiced, 10))) if len(voiced) > 10 else 0.0
    pace = words / secs
    quiet, longest, run = rms < 0.03 * rms.max(), 0, 0
    for q in quiet:
        run = run + 1 if q else 0
        longest = max(longest, run)
    pause = longest * 256 / 16000
    off = lambda x, lo, hi, width: max(0.0, 1 - max(lo - x, x - hi, 0) / width)
    return 0.5 * off(move, 8, 16, 6) + 0.35 * off(pace, 2.6, 3.2, 1.2) + 0.15 * off(pause, 0, 0.45, 0.6), {"move": round(move, 1), "pace": round(pace, 2), "pause": round(pause, 2)}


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
        need, passed = float(job.get("min_score", 0.9)), 0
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
                if 0.7 <= ok < 0.9 and fair(text, heard):
                    ok = 0.9
            # A take that runs far too long or far too short has trailed off or swallowed words, whatever was heard.
            if not (n / 5.5 <= secs <= n / 1.5 + 1.0):
                ok = min(ok, 0.5)
            told, why = telling(wav.squeeze(0).numpy(), model.sr, n)
            take = {"told": round(told, 3), "file": path, "secs": round(secs, 3), "score": round(ok, 3), "heard": heard, "tries": attempt + 1}
            print(f"  [voice] line {i + 1} take {attempt + 1}: {secs:.1f} s of speech in {time.time() - t1:.0f} s, match {ok:.2f}, told {told:.2f} {why}", file=sys.stderr, flush=True)
            # A take that says the words beats one that does not; between two that do, the better told one.
            rank = lambda t: (t["score"] >= need, t["told"] if t["score"] >= need else t["score"])
            if best is None or rank(take) > rank(best):
                best = take
            passed += ok >= need
            # Enough takes, unless the best one still gabbles or drones: then one more, as long as there are tries left.
            # Past the time budget (a slow machine) the first good take of each line will do: the whole job has a deadline.
            if passed and time.time() - t0 > float(job.get("budget", 1200)):
                break
            if passed >= int(job.get("takes", 1)) and (best["told"] >= 0.7 or passed > int(job.get("takes", 1))):
                break
        for attempt in range(int(job.get("tries", 3))):
            path = f"{line['out']}.take{attempt}.wav"
            if path == best["file"]:
                os.replace(path, line["out"])
            elif os.path.exists(path):
                os.remove(path)
        best["file"] = line["out"]
        best["tries"] = attempt + 1 if best["score"] < need else best["tries"]
        out.append(best)
    print("RESULT " + json.dumps(out), flush=True)


if __name__ == "__main__":
    main()
