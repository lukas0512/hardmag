// Depth for the reel's photos, so the camera can move through a still (templates.ts paints it, depth.py
// measures it). It borrows the storyteller voice's Python environment: where that is not installed, or
// the model fails, the photos simply stay flat and the reel is made as before.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { readyPython } from "./voice.ts";
import type { ReelShot } from "./templates.ts";

// A flyer, a record sleeve or a screenshot is flat: bending it only makes its lettering wobble. Going by
// the picture itself: drawn graphics are made of large areas of exactly one colour, photographs never are
// (even a black club wall has grain). Near-black and near-white areas say nothing either way and are left out.
async function drawn(file: string): Promise<boolean> {
  const { data, info } = await sharp(file).resize(360, 360, { fit: "inside" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  let flat = 0, seen = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const c = data[y * w + x];
    if (c < 24 || c > 236) continue;
    seen++;
    let d = 0;
    for (const o of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) d = Math.max(d, Math.abs(data[y * w + x + o] - c));
    if (d <= 1) flat++;
  }
  return seen > 2000 && flat / seen > 0.42;
}

/** Adds `depth` to every photo that has some. Returns how many got it. */
export async function addDepth(shots: ReelShot[]): Promise<number> {
  if (/^(0|off|no)$/i.test(process.env.REEL_DEPTH ?? "") || !shots.length) return 0;
  const py = readyPython();
  if (!py) return 0;
  try {
    const todo: ReelShot[] = [];
    for (const s of [...new Set(shots)]) if (!(await drawn(s.file))) todo.push(s);
    if (!todo.length) return 0;
    const job = { photos: todo.map((s) => ({ file: s.file, out: s.file.replace(/\.\w+$/, ".depth.png") })) };
    const r = spawnSync(py, [fileURLToPath(new URL("./depth.py", import.meta.url))], {
      input: JSON.stringify(job), encoding: "utf8", maxBuffer: 1 << 26, timeout: 10 * 60 * 1000,
      env: { ...process.env, PYTHONWARNINGS: "ignore", HF_HUB_DISABLE_PROGRESS_BARS: "1", TOKENIZERS_PARALLELISM: "false" },
    });
    const line = (r.stdout ?? "").split("\n").find((l) => l.startsWith("RESULT "));
    if (r.status !== 0 || !line) throw new Error(`the depth process ended with ${r.signal ?? r.status}: ${(r.stderr ?? "").trim().split("\n").pop()?.slice(0, 160)}`);
    const made = JSON.parse(line.slice(7)) as { out: string; spread: number }[];
    let n = 0;
    for (const [i, s] of todo.entries()) {
      const m = made[i];
      // Too little depth (a wall, a crowd seen from far away) is not worth the move.
      if (!m?.out || m.spread < 0.22 || !fs.existsSync(m.out)) continue;
      // The subject's depth: what the photo's focal point is standing at. That plane holds still.
      const { data, info } = await sharp(m.out).resize(108, Math.max(8, Math.round((108 * s.height) / 1080)), { fit: "fill" }).greyscale().raw().toBuffer({ resolveWithObject: true });
      const cx = Math.round((s.fx / 1080) * (info.width - 1)), cy = Math.round((s.fy / s.height) * (info.height - 1));
      const near: number[] = [];
      for (let y = Math.max(0, cy - 6); y <= Math.min(info.height - 1, cy + 6); y++) for (let x = Math.max(0, cx - 6); x <= Math.min(info.width - 1, cx + 6); x++) near.push(data[y * info.width + x]);
      near.sort((a, b) => a - b);
      s.depth = { file: m.out, focus: Math.min(0.9, Math.max(0.35, near[Math.floor(near.length * 0.6)] / 255)) };
      n++;
    }
    return n;
  } catch (e) {
    console.warn(`  [reel] photos stay flat: ${(e as Error).message.slice(0, 200)}`);
    return 0;
  }
}
