// Music for our videos: a music page never posts in silence. In this order:
//   1. a track by the artist the post is about, 2. a track of the post's sound (techno, house...): both only with
//      written permission from the artist or the label, listed in state/music.json with the files in music/;
//   3. our own loop in the post's genre (groove.ts).
// Never a record without permission (Instagram mutes or removes those), never stock music.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PATHS, ROOT } from "./config.ts";
import { makeGroove, STYLE_BPM, type Style } from "./groove.ts";

export type Track = {
  artist: string;
  title: string;
  file: string; // relative to the repo, e.g. music/folamour-ibiza.mp3
  start?: number; // second where the clip starts (the drop, the hook)
  genres: string[]; // e.g. ["house"], ["hard techno", "fast groove"]
  permission: string; // who said yes, where and when, e.g. "DM from @label, 2026-11-27"
};

const FILE = path.join(ROOT, "state", "music.json");
const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function library(): Track[] {
  if (!fs.existsSync(FILE)) return [];
  const all: Track[] = JSON.parse(fs.readFileSync(FILE, "utf8")).tracks ?? [];
  return all.filter((t) => t.permission?.trim() && fs.existsSync(path.join(ROOT, t.file)));
}

// names: artists in the post (headliner first). genres: the post's sound(s).
export function pickTrack(names: string[], genres: string[] = [], seed = new Date().toISOString().slice(0, 10)): Track | undefined {
  const lib = library();
  if (!lib.length) return;
  const wanted = names.map(norm).filter((n) => n.length > 2);
  const byArtist = lib.find((t) => wanted.some((n) => n === norm(t.artist) || n.includes(norm(t.artist))));
  if (byArtist) return byArtist;
  const g = genres.map(norm);
  const byGenre = lib.filter((t) => t.genres.some((x) => g.includes(norm(x))));
  if (!byGenre.length) return;
  // Rotate through the matching tracks day by day, so the same song doesn't follow us around.
  const h = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return byGenre[h % byGenre.length];
}

export const trackCredit = (t?: Track) => (t ? `🎵 ${t.artist} – ${t.title}` : "");

/** What plays under a clip. secs is a whole number of bars, so cuts and loops land on the beat. */
export type Sound = { file: string; start: number; secs: number; bpm: number; label: string; track?: Track };
export const STORY_BEATS = 32; // 8 bars, 13 to 16 seconds
export const COVER_BEATS = 16; // 4 bars, and it loops

const styleOf = (g = ""): Style | undefined => (Object.keys(STYLE_BPM) as Style[]).find((s) => s === g.trim().toUpperCase());
export function soundFor(o: { names?: string[]; genres?: string[]; seed: string; beats: number; loop?: boolean }): Sound {
  const genres = o.genres ?? [];
  // A sad story keeps its quiet sound: no party track over it, whatever the library has.
  const track = genres[0] === "CALM" ? undefined : pickTrack(o.names ?? [], genres, o.seed);
  if (track) return { file: path.join(ROOT, track.file), start: track.start ?? 0, secs: +((o.beats * 60) / 130).toFixed(3), bpm: 130, label: `${track.artist} – ${track.title}`, track };
  const known = genres.map(styleOf).find(Boolean);
  // No genre to go by (a poll, politics, gear): house one time, techno the next.
  const style = known ?? ([...o.seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 2 ? "HOUSE" : "TECHNO");
  const file = makeGroove(path.join(PATHS.tmp, `${o.seed.replace(/[^\w-]/g, "")}-${o.beats}.wav`), style, o.beats, o.seed, o.loop);
  return { file, start: 0, secs: +((o.beats * 60) / STYLE_BPM[style]).toFixed(3), bpm: STYLE_BPM[style], label: `${style.toLowerCase()} · ${STYLE_BPM[style]} BPM` };
}

/** How loud the lows, mids and highs are in each frame (0-1), so what moves on screen moves with the music. */
export function levels(s: Sound, fps = 30): number[][] {
  const frames = Math.round(s.secs * fps), rate = 24000, per = rate / fps;
  return ["lowpass=f=140", "highpass=f=250,lowpass=f=2200", "highpass=f=5000"].map((af) => {
    const r = spawnSync("ffmpeg", ["-v", "error", "-ss", String(s.start), "-t", String(s.secs), "-i", s.file, "-ac", "1", "-af", af, "-ar", String(rate), "-f", "s16le", "-"], { maxBuffer: 64e6 });
    const pcm = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.byteLength / 2));
    const e = Array.from({ length: frames }, (_, f) => { let x = 0; for (let i = Math.floor(f * per); i < (f + 1) * per && i < pcm.length; i++) x += pcm[i] ** 2; return Math.sqrt(x / per); });
    const top = Math.max(...e, 1);
    return e.map((x) => +(x / top).toFixed(2));
  });
}
