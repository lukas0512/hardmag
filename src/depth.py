# How far each part of a photo is from the camera, so a reel can move through a still the way a camera
# would (templates.ts: what is near slides one way, what is far the other). Depth Anything V2 Small
# (Apache 2.0), running here on the CPU, about a second a photo. Runs in the storyteller's Python
# environment (voice.ts), which already has everything it needs.
#   stdin   {"photos": [{"file": "...jpg", "out": "...png"}]}
#   stdout  RESULT [{"out": "...png", "spread": 0.31}]   spread: how much depth the photo has (0 = flat)
# The map is a small grey PNG: near is white, far is black.
import contextlib
import json
import sys


def main():
    job = json.load(sys.stdin)
    with contextlib.redirect_stdout(sys.stderr):
        import numpy as np
        from PIL import Image, ImageFilter
        from transformers import pipeline
        from transformers.utils import logging

        logging.set_verbosity_error()
        logging.disable_progress_bar()

        pipe = pipeline("depth-estimation", model="depth-anything/Depth-Anything-V2-Small-hf", device="cpu")
        out = []
        for p in job["photos"]:
            try:
                img = Image.open(p["file"]).convert("RGB")
                d = np.asarray(pipe(img)["depth"], dtype=np.float32)
                lo, hi = np.percentile(d, 2), np.percentile(d, 98)
                d = np.clip((d - lo) / max(1e-6, hi - lo), 0, 1)
                spread = float(np.percentile(d, 90) - np.percentile(d, 10))
                w = 540
                g = Image.fromarray((d * 255).astype(np.uint8)).resize((w, max(2, round(w * img.height / img.width))), Image.LANCZOS)
                g = g.filter(ImageFilter.GaussianBlur(3))  # soft edges: a hard step in depth tears the picture
                g.save(p["out"])
                out.append({"out": p["out"], "spread": round(spread, 3)})
            except Exception as e:  # one bad photo never stops the others
                print(f"[depth] {p['file']}: {e}", file=sys.stderr)
                out.append({"out": "", "spread": 0})
    print("RESULT " + json.dumps(out))


if __name__ == "__main__":
    main()
