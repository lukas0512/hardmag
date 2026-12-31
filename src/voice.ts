// The voice of our reels. Two open speech models, both running on this machine or on the GitHub runner,
// with no account, no key and nothing to pay per reel. Both voices are synthetic; nobody's is cloned.
//   storyteller  Chatterbox (MIT): has a dial for feeling, so a line can sound like somebody who can't wait
//                to tell you. Heavy (a Python environment of about 1 GB and 3 GB of model) and slow (about
//                three seconds of work per second of speech), and every clip is checked by ear before use
//                (voice-expressive.py). The default.
//   plain        Kokoro (Apache 2.0): light, fast, clear, and always in the same even tone. What the reels
//                fall back to when the storyteller cannot be installed, breaks, or fluffs a line three times.
// HARDMAG_VOICE_ENGINE=plain goes straight to Kokoro.
// The engine is big (about 400 MB with its model), so it lives once outside the project, in
// ~/.cache/hardmag-tts (HARDMAG_TTS_DIR), not in node_modules: every worktree shares the one copy and
// the 20-minute scheduler runs never download it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const DIR = process.env.HARDMAG_TTS_DIR || path.join(os.homedir(), ".cache", "hardmag-tts");
const KOKORO = "kokoro-js@1.2.1";
// Who reads. Chosen by measuring 19 of the model's voices on the same lines (December 2026): how far the
// pitch travels in a sentence is most of what makes a voice sound keen or bored. am_michael, the first
// choice, was the flattest of the lively ones (10 semitones); af_bella moves twice as far (20) and is one of
// the model's two best-made voices; am_puck (18) and am_fenrir (16) are the liveliest men.
//   VOICE    the presenter: tells the story
//   VOICE_2  the second presenter: says "our take", and takes every other story of the weekly round-up
//            (HARDMAG_VOICE_2=none for one voice only)
export const VOICE = process.env.HARDMAG_VOICE || "af_bella";
export const VOICE_2 = /^(none|off|0)$/i.test(process.env.HARDMAG_VOICE_2 ?? "") ? undefined : process.env.HARDMAG_VOICE_2 || "am_puck";
export const VOICE_SPEED = Number(process.env.HARDMAG_VOICE_SPEED || 1.17);

let engine: Promise<any> | undefined;
function load() {
  engine ??= (async () => {
    const entry = path.join(DIR, "node_modules", "kokoro-js", "dist", "kokoro.js");
    if (!fs.existsSync(entry)) {
      console.log(`  [voice] installing the speech engine once into ${DIR} (about 400 MB)`);
      fs.mkdirSync(DIR, { recursive: true });
      if (!fs.existsSync(path.join(DIR, "package.json"))) fs.writeFileSync(path.join(DIR, "package.json"), '{"name":"hardmag-tts","private":true}\n');
      const r = spawnSync("npm", ["install", "--prefix", DIR, "--no-audit", "--no-fund", "--loglevel", "error", KOKORO], { stdio: "inherit" });
      if (r.status !== 0 || !fs.existsSync(entry)) throw new Error("could not install the speech engine");
    }
    const { KokoroTTS } = await import(pathToFileURL(entry).href);
    return KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
  })();
  return engine;
}

// Text as it should be said. The script is written for the ear already (write.ts); this only fixes what a
// speech model trips on: symbols, scene shorthand and letters it would spell out or swallow.
const SAY: [RegExp, string][] = [
  // A word in capitals is spelled out letter by letter: names shout on a poster, not in a sentence.
  [/\bK[ØO]MPLEX\b/gi, "Complex"], [/\bLux Fr[áa]gil\b/gi, "Looks Frah-zheel"], [/\bMoMA\b/g, "Moma"], [/\bRoRo\b/g, "Ro Ro"],
  [/\bb2b\b/gi, "back to back"], [/\bNYE\b/g, "New Year's Eve"], [/\bDJs\b/g, "D Jays"], [/\bDJ\b/g, "D J"], [/\bEP\b/g, "E P"], [/\bLP\b/g, "L P"],
  [/\bBPM\b/gi, "B P M"], [/\bhardmag\.pt\b/gi, "hard mag dot P T"], [/\bHARDMAG\b/g, "Hard Mag"], [/\bvs\.?\b/gi, "versus"], [/\bft\.?\b/gi, "featuring"],
  [/\s&\s/g, " and "], [/(\d)\s?[–—-]\s?(\d)/g, "$1 to $2"], [/[–—]/g, ", "], [/€\s?(\d[\d.,]*)/g, "$1 euros"], [/(\d[\d.,]*)\s?€/g, "$1 euros"], [/£\s?(\d[\d.,]*)/g, "$1 pounds"], [/\$\s?(\d[\d.,]*)/g, "$1 dollars"],
  [/[øØ]/g, "o"], [/[“”"«»]/g, ""], [/[‘’]/g, "'"], [/\s+/g, " "],
];
export const sayable = (t: string) => SAY.reduce((s, [re, to]) => s.replace(re, to), t).trim();

function wav(samples: Float32Array, rate: number): Buffer {
  // Cut the silence the model leaves at both ends, keeping a breath of 40 ms, so cuts land on the words.
  const loud = (i: number) => Math.abs(samples[i]) > 0.012;
  let a = 0, b = samples.length - 1;
  while (a < b && !loud(a)) a++;
  while (b > a && !loud(b)) b--;
  const pad = Math.round(0.04 * rate);
  const cut = samples.subarray(Math.max(0, a - pad), Math.min(samples.length, b + pad));
  const buf = Buffer.alloc(44 + cut.length * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + cut.length * 2, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(cut.length * 2, 40);
  for (let i = 0; i < cut.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, cut[i])) * 32767), 44 + i * 2);
  return buf;
}

export type Spoken = { text: string; file: string; secs: number; engine?: "storyteller" | "plain" };

/** Each line as its own clip (so every scene of the reel can be as long as its sentence). */
// feel: how much feeling the storyteller puts into the line, 0.3 (flat) to 1 (very excited). voice and speed
// are for the plain voice only.
export type Line = string | { text: string; voice?: string; speed?: number; feel?: number };

/* ---------- The storyteller (Chatterbox, in its own Python environment) ---------- */
export const ENGINE = /^(plain|kokoro)$/i.test(process.env.HARDMAG_VOICE_ENGINE ?? "") ? "plain" : "storyteller";
const DIR2 = process.env.HARDMAG_VOICE2_DIR || path.join(os.homedir(), ".cache", "hardmag-voice2");
const PINS = ["chatterbox-tts==0.1.7", "faster-whisper==1.2.1", "setuptools<81"];
// Faster than this and a listener who is not a native speaker loses words; the model speeds up when excited.
const MAX_WPS = Number(process.env.HARDMAG_VOICE_MAX_WPS || 3.3);

// Does this Python start? Not the same as "the file is there": it is a link to a Python uv keeps elsewhere, and
// on GitHub that one was missing from the cache, so the link pointed at nothing.
const runs = (py: string) => spawnSync(py, ["-c", "import sys"], { stdio: "ignore" }).status === 0;

function storytellerPython(): string {
  const py = path.join(DIR2, ".venv", "bin", "python"), ready = path.join(DIR2, "ready");
  if (fs.existsSync(ready) && fs.readFileSync(ready, "utf8").trim() === PINS.join(" ") && runs(py)) return py;
  if (spawnSync("uv", ["--version"], { stdio: "ignore" }).status !== 0) throw new Error("uv is not installed (it sets up the Python environment)");
  console.log(`  [voice] installing the storyteller voice once into ${DIR2} (about 1 GB, plus 3 GB of model on first use)`);
  fs.mkdirSync(DIR2, { recursive: true });
  const run = (args: string[]) => {
    // uv's own Python goes in DIR2 too: whoever keeps that folder (the GitHub cache) keeps a voice that works.
    const r = spawnSync("uv", args, { stdio: ["ignore", "ignore", "inherit"], cwd: DIR2, env: { ...process.env, UV_PYTHON_INSTALL_DIR: path.join(DIR2, "python"), UV_PYTHON_PREFERENCE: "only-managed" } });
    if (r.status !== 0) throw new Error(`uv ${args.slice(0, 3).join(" ")} failed`);
  };
  fs.rmSync(ready, { force: true });
  if (!runs(py)) {
    fs.rmSync(path.join(DIR2, ".venv"), { recursive: true, force: true }); // half an environment stops uv
    run(["venv", "--python", "3.11", ".venv"]);
  }
  // On Linux the default torch build brings 5 GB of graphics-card libraries the runner has no use for.
  if (process.platform === "linux") run(["pip", "install", "--python", py, "torch==2.6.0", "torchaudio==2.6.0", "--index-url", "https://download.pytorch.org/whl/cpu"]);
  run(["pip", "install", "--python", py, ...PINS]);
  fs.writeFileSync(ready, PINS.join(" ") + "\n");
  return py;
}

// The storyteller's Python, when it is already installed (depth.ts borrows it; it never installs it).
export function readyPython(): string | undefined {
  const py = path.join(DIR2, ".venv", "bin", "python"), ready = path.join(DIR2, "ready");
  return fs.existsSync(ready) && runs(py) ? py : undefined;
}

function seconds(file: string): number {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  return Number(r.stdout.trim()) || 0;
}

function speakStoryteller(lines: { text: string; feel?: number }[], dir: string, name: string): Spoken[] {
  const py = storytellerPython();
  // cfg is the model's pace dial: at 0.4 to 0.5 an excited line ran at 3.5 to 4.8 words a second, too fast to follow.
  const job = {
    budget: 20 * 60, // seconds; after that one good take a line, so a slow runner still finishes inside the timeout below
    tries: 4, takes: Number(process.env.HARDMAG_VOICE_TAKES || 2), // two good takes of every line, the better told one is used
    lines: lines.map((l, i) => ({ text: sayable(l.text), out: path.join(dir, `${name}-raw${i}.wav`), feel: Math.min(1.1, Math.max(0.3, l.feel ?? 0.75)), cfg: 0.3 })),
  };
  const r = spawnSync(py, [fileURLToPath(new URL("./voice-expressive.py", import.meta.url))], {
    input: JSON.stringify(job), encoding: "utf8", stdio: ["pipe", "pipe", "inherit"], maxBuffer: 1 << 26, timeout: 40 * 60 * 1000,
    env: { ...process.env, PYTHONWARNINGS: "ignore", TOKENIZERS_PARALLELISM: "false" },
  });
  const line = (r.stdout ?? "").split("\n").find((l) => l.startsWith("RESULT "));
  if (r.status !== 0 || !line) throw new Error(`the voice process ended with ${r.signal ?? r.status}`);
  const made = JSON.parse(line.slice(7)) as { file: string; secs: number; score: number; heard: string; tries: number }[];
  const bad = made.findIndex((m) => m.score < 0.9);
  if (bad >= 0) throw new Error(`line ${bad + 1} was not said as written after ${made[bad].tries} takes (heard: "${made[bad].heard.slice(0, 120)}")`);
  return made.map((m, i) => {
    // Cut the silence at both ends, and rein the pace in when the excitement ran away with it.
    const file = path.join(dir, `${name}-say${i}.wav`);
    const trim = "silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.03";
    // Inside a line the voice never stops for longer than a breath (a full stop used to cost 0.5 to 0.9 s).
    const breath = "silenceremove=stop_periods=-1:stop_duration=0.32:stop_silence=0.28:stop_threshold=-40dB";
    const probe = path.join(dir, `${name}-trim${i}.wav`);
    const t = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", m.file, "-af", `${trim},areverse,${trim},areverse,${breath}`, "-ac", "1", "-ar", "24000", probe], { encoding: "utf8" });
    if (t.status !== 0) throw new Error(`could not trim the voice: ${(t.stderr || "").slice(0, 200)}`);
    const wps = job.lines[i].text.split(/\s+/).length / Math.max(0.5, seconds(probe));
    const tempo = wps > MAX_WPS ? Math.max(0.82, MAX_WPS / wps) : 1;
    if (tempo < 1) {
      const s = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", probe, "-af", `atempo=${tempo.toFixed(4)}`, "-ac", "1", "-ar", "24000", file], { encoding: "utf8" });
      if (s.status !== 0) throw new Error(`could not pace the voice: ${(s.stderr || "").slice(0, 200)}`);
      fs.rmSync(probe, { force: true });
    } else fs.renameSync(probe, file);
    fs.rmSync(m.file, { force: true });
    return { text: job.lines[i].text, file, secs: seconds(file), engine: "storyteller" as const };
  });
}
// A reel made again with the same words (a new clip, a new photo) keeps its recording: the note next to
// the clips says what was said and how, and a take is only used again when nothing of that changed.
const noteOf = (dir: string, name: string) => path.join(dir, `${name}-said.json`);
const asked = (lines: Line[], voice: string, speed: number) => JSON.stringify(lines.map((l) => (typeof l === "string" ? { text: sayable(l) } : { text: sayable(l.text), feel: l.feel, voice: l.voice ?? voice, speed: l.speed ?? speed })));
function keep(dir: string, name: string, key: string, said: Spoken[]): Spoken[] {
  fs.writeFileSync(noteOf(dir, name), JSON.stringify({ key, said }, null, 1) + "\n");
  return said;
}

export async function speak(lines: Line[], dir: string, name: string, voice = VOICE, speed = VOICE_SPEED): Promise<Spoken[]> {
  fs.mkdirSync(dir, { recursive: true });
  const key = asked(lines, voice, speed);
  try {
    const note = JSON.parse(fs.readFileSync(noteOf(dir, name), "utf8")) as { key: string; said: Spoken[] };
    if (note.key === key && note.said.length === lines.length && note.said.every((x) => fs.existsSync(x.file)) && (ENGINE !== "storyteller" || note.said[0]?.engine === "storyteller")) {
      console.log("  [voice] same words as the last time: keeping that recording");
      return note.said;
    }
  } catch {}
  if (ENGINE === "storyteller") {
    try {
      return keep(dir, name, key, speakStoryteller(lines.map((l) => (typeof l === "string" ? { text: l } : l)), dir, name));
    } catch (e) {
      console.warn(`  [voice] the storyteller voice is out (${(e as Error).message.slice(0, 240)}): using the plain voice for this reel`);
    }
  }
  const tts = await load();
  const out: Spoken[] = [];
  for (const [i, l] of lines.entries()) {
    const line = typeof l === "string" ? { text: l } : l;
    const text = sayable(line.text);
    const a = await tts.generate(text, { voice: line.voice ?? voice, speed: line.speed ?? speed });
    const buf = wav(a.audio as Float32Array, a.sampling_rate);
    const file = path.join(dir, `${name}-say${i}.wav`);
    fs.writeFileSync(file, buf);
    out.push({ text, file, secs: (buf.length - 44) / 2 / a.sampling_rate, engine: "plain" });
  }
  return keep(dir, name, key, out);
}

const BED = Number(process.env.HARDMAG_BED || 0.8);
/** The narration over the reel's own loop: each line starts at its second; the loop ducks under the voice.
 *  The voice gets a presenter's microphone first (less boom, more presence and air), so it cuts through on a phone. */
export function mixNarration(bed: string, lines: { file: string; at: number }[], out: string, secs: number, calm = false): string {
  const inputs = ["-i", bed, ...lines.flatMap((l) => ["-i", l.file])];
  const voices = lines.map((l, i) => `[${i + 1}:a]aresample=44100,highpass=f=85,equalizer=f=260:t=q:w=1.1:g=-2,equalizer=f=3200:t=q:w=1.2:g=3,highshelf=f=8500:g=2.5,adelay=${Math.round(l.at * 1000)}:all=1[v${i}]`).join(";");
  const graph =
    `${voices};${lines.map((_, i) => `[v${i}]`).join("")}amix=inputs=${lines.length}:normalize=0,acompressor=threshold=0.12:ratio=2.4:attack=12:release=180:makeup=2.6,alimiter=limit=0.85:level=0,apad=whole_dur=${secs.toFixed(3)},asplit[say][key];` +
    // The music is part of the reel, not wallpaper (the user asked for more of it, 31 December 2026): it dips under the
    // voice, makes room for it in the band where words live, and is back within a beat. A sad story keeps the quiet bed.
    (calm ? `[0:a]volume=0.42[bed];[bed][key]sidechaincompress=threshold=0.015:ratio=12:attack=10:release=380[duck];`
      : `[0:a]volume=${BED},equalizer=f=2200:t=q:w=0.9:g=-3[bed];[bed][key]sidechaincompress=threshold=0.03:ratio=3.2:attack=8:release=200[duck];`) +
    `[duck][say]amix=inputs=2:normalize=0:duration=first,loudnorm=I=-14:TP=-1.5:LRA=9,aresample=44100[a]`; // Instagram's level, and room at the top so its encoder does not clip
  const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", graph, "-map", "[a]", "-t", secs.toFixed(3), "-ar", "44100", "-ac", "2", out], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`voice mix failed: ${(r.stderr || "").slice(0, 300)}`);
  return out;
}
