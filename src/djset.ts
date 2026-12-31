// The music of a guide reel: a small DJ set. While a night is told you hear its own sound (hard techno, fast
// groove, house...), all of it in one key and one tempo, so the nights are mixed into each other and every change
// of night lands on a drop. A headliner's own record plays over their night when we have it in writing
// (music.ts, state/music.json); otherwise our loop in that genre (groove.ts). Never a record without permission.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PATHS, ROOT } from "./config.ts";
import { makeGroove, STYLE_BPM, type Style } from "./groove.ts";
import { library, type Track } from "./music.ts";

const SR = 44100;
export type SetPart = { style: Style; track?: Track };

const plain = (s = "") => s.normalize("NFKD").replace(/[^\p{L}\p{N} ]/gu, "").trim().toUpperCase();
/** The sound of a night: its genre, and the headliner's own track if we may use one. */
export function partFor(genre: string, headliner = ""): SetPart {
  const g = plain(genre);
  const style = (Object.keys(STYLE_BPM) as Style[]).filter((s) => s !== "CALM").sort((a, b) => b.length - a.length).find((s) => g.includes(s))
    ?? (/HARD|SCHRANZ|INDUSTRIAL/.test(g) ? "HARD TECHNO" : /TRANCE|HARDGROOVE|GROOVE/.test(g) ? "FAST GROOVE" : /DISCO|GARAGE|AFRO|FUNK/.test(g) ? "HOUSE" : "TECHNO");
  const who = plain(headliner);
  return { style, track: who ? library().find((t) => plain(t.artist) === who) : undefined };
}
/** One tempo for the whole set: the average of its nights. */
export const setTempo = (parts: SetPart[]) => Math.round(parts.reduce((n, p) => n + STYLE_BPM[p.style], 0) / Math.max(1, parts.length));

function pcmOf(file: string, start = 0, secs?: number): Int16Array {
  const r = spawnSync("ffmpeg", ["-v", "error", "-ss", String(start), ...(secs ? ["-t", String(secs)] : []), "-i", file, "-ac", "2", "-ar", String(SR), "-f", "s16le", "-"], { maxBuffer: 256e6 });
  if (r.status !== 0 || !r.stdout.length) throw new Error(`could not read ${path.basename(file)}`);
  return new Int16Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + (r.stdout.byteLength & ~3)));
}

/** scenes: how many beats each lasts and what plays in it. */
export function makeSet(file: string, bpm: number, scenes: (SetPart & { beats: number })[], seed: string): string {
  const beat = 60 / bpm, total = scenes.reduce((n, s) => n + s.beats, 0), n = Math.round(total * beat * SR);
  const out = [new Float32Array(n), new Float32Array(n)];
  let at = 0;
  for (const [i, s] of scenes.entries()) {
    const from = Math.round(at * beat * SR), len = Math.min(n - from, Math.round(s.beats * beat * SR));
    at += s.beats;
    let pcm: Int16Array | undefined;
    if (s.track) try { pcm = pcmOf(path.join(ROOT, s.track.file), s.track.start ?? 0, s.beats * beat); } catch (e) { console.warn(`  [set] ${(e as Error).message}: our own loop instead`); }
    if (!pcm) {
      // The second half of a groove is the one with everything in it, and it opens with a crash: that is the drop.
      const half = Math.ceil(s.beats / 4) * 4 + 4, wav = path.join(PATHS.tmp, `${seed}-set${i}.wav`);
      makeGroove(wav, s.style, 2 * half, seed, false, bpm); // the same seed everywhere: the same key
      pcm = pcmOf(wav, half * beat, s.beats * beat);
      fs.rmSync(wav, { force: true });
    }
    // Every part equally loud: the genres are not, and neither are records.
    let sum = 0; for (const v of pcm) sum += (v / 32768) ** 2;
    const gain = 0.2 / Math.sqrt(sum / pcm.length || 1);
    // The way out: the lows are filtered away over the last two beats and noise rises, so the next night drops.
    const last = i === scenes.length - 1, fill = last ? 0 : Math.round(2 * beat * SR), edge = Math.round(0.004 * SR);
    for (const c of [0, 1]) {
      let low = 0, l2 = 0, prev = 0;
      for (let k = 0; k < len; k++) {
        let x = ((pcm[2 * k + c] ?? 0) / 32768) * gain;
        const p = fill ? Math.max(0, (k - (len - fill)) / fill) : 0;
        const a = 1 - Math.exp((-2 * Math.PI * (30 + 900 * p * p)) / SR);
        low += a * (x - low); l2 += a * (low - l2); // runs all the time, so it opens without a click
        if (p > 0) {
          x -= Math.min(1, p * 4) * l2;
          const w = Math.random() * 2 - 1; x += 0.11 * p * p * (w - prev); prev = w;
        }
        if (last) x *= Math.min(1, (len - k) / (1.1 * SR));
        out[c][from + k] = x * Math.min(1, k / edge, (len - k) / edge);
      }
    }
  }
  let peak = 0; for (const b of out) for (let i = 0; i < n; i++) { b[i] = Math.tanh(1.15 * b[i]); peak = Math.max(peak, Math.abs(b[i])); }
  const g = 0.75 / (peak || 1), pcm = Buffer.alloc(44 + n * 4);
  pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + n * 4, 4); pcm.write("WAVEfmt ", 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
  pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write("data", 36); pcm.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) for (const c of [0, 1]) pcm.writeInt16LE(Math.round(out[c][i] * g * 32767), 44 + i * 4 + c * 2);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, pcm);
  return file;
}
