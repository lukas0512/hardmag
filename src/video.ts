// Turns a cover into a short motion clip for the first carousel slide:
// the photo slowly pushes in under the static HARDMAG overlay, with the text layer fading in,
// over the post's own music (music.ts): a permitted track, or our loop in its genre.
import { spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { cover, type PostContent } from "./templates.ts";
import { renderSlides, renderFrames } from "./render.ts";
import type { Slide } from "./templates.ts";
import type { Sound } from "./music.ts";

const SECONDS = 7.385; // a silent clip: 4 bars at 130
const FPS = 30;

export const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

const audioIn = (t?: Sound) => (t ? ["-ss", String(t.start), "-t", String(t.secs), "-i", t.file] : []);
// Our own loops are cut to the bar and carry their own ending; a record gets short fades.
const audioOut = (t: Sound | undefined, index: number) =>
  t
    ? ["-map", `${index}:a`, "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-af", `${t.track ? `afade=t=in:st=0:d=0.3,afade=t=out:st=${t.secs - 0.6}:d=0.6,` : ""}alimiter=limit=0.9:level=disabled`]
    : ["-an"];

export async function renderCoverVideo(p: PostContent, total: number, outDir: string, sound?: Sound): Promise<string | undefined> {
  if (!hasFfmpeg || !p.imagePath) return;
  try {
    const [overlay] = await renderSlides([cover(p, total, true)], outDir, "png");
    const out = path.join(outDir, `${p.slug}-1.mp4`);
    const h = p.photoMode === "framed" ? (p.photoHeight ?? 780) : 1350;
    const secs = sound?.secs ?? SECONDS, frames = Math.round(secs * FPS);
    // Photo: upscale 2x first so the slow zoom stays smooth, then push in ~8% over the clip.
    const photo =
      `[0:v]scale=2160:-2:flags=lanczos,zoompan=z='1+0.08*on/${frames}':d=${frames}:` +
      `x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=1080x${h}:fps=${FPS},` +
      `pad=1080:1350:0:0:color=0x0b0b0c[bg];` + // no colour change here: the photo already carries the finish (photo.ts)
      `[1:v]format=rgba[ov];[bg][ov]overlay=0:0:format=auto,format=yuv420p[v]`;
    const r = spawnSync(
      "ffmpeg",
      [
        "-y", "-loglevel", "error",
        "-loop", "1", "-i", p.imagePath,
        "-loop", "1", "-i", overlay,
        ...audioIn(sound),
        "-filter_complex", photo,
        "-map", "[v]", ...audioOut(sound, 2),
        "-t", String(secs), "-r", String(FPS),
        "-c:v", "libx264", "-profile:v", "high", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        out,
      ],
      { encoding: "utf8" },
    );
    fs.rmSync(overlay, { force: true });
    if (r.status !== 0) {
      console.warn(`  [video] ffmpeg failed: ${(r.stderr || "").slice(0, 300)}`);
      return;
    }
    return out;
  } catch (e) {
    console.warn(`  [video] ${(e as Error).message}`);
    return;
  }
}

// Frames of an animated slide (its page defines window.draw(t)) encoded as a clip, with `audio` when given.
// stillAt: the second whose frame is kept as the still.
async function encodeAnimation(slide: Slide, outDir: string, secs: number, stillAt: number, audio: { input: string[]; output: string[] }, rate: string[] = []): Promise<{ video?: string; still: string }> {
  const dir = path.join(outDir, `${slide.name}-frames`);
  const frames = Math.round(secs * FPS);
  const files = await renderFrames(slide, dir, frames, FPS);
  const still = path.join(outDir, `${slide.name}.jpg`);
  fs.copyFileSync(files[Math.min(files.length - 1, Math.round(stillAt * FPS))], still);
  if (!hasFfmpeg) return { still };
  const out = path.join(outDir, `${slide.name}.mp4`);
  const r = spawnSync(
    "ffmpeg",
    [
      "-y", "-loglevel", "error",
      "-framerate", String(FPS), "-i", path.join(dir, "%04d.jpg"),
      ...audio.input,
      "-map", "0:v", ...audio.output, "-t", String(secs),
      "-c:v", "libx264", "-profile:v", "high", "-preset", "medium", "-crf", "19", ...rate, "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", out,
    ],
    { encoding: "utf8" },
  );
  fs.rmSync(dir, { recursive: true, force: true });
  if (r.status !== 0) {
    console.warn(`  [video] ffmpeg failed: ${(r.stderr || "").slice(0, 300)}`);
    return { still };
  }
  return { video: out, still };
}

// A clip as long as its sound. Returns it and a still (by default the first frame, the finished design, used
// as the thumbnail). The bitrate is capped: hosting stops at 20 MB, and Instagram re-encodes everything anyway.
export function renderAnimation(slide: Slide, outDir: string, sound?: Sound, stillAt = 0): Promise<{ video?: string; still: string }> {
  return encodeAnimation(slide, outDir, sound?.secs ?? SECONDS, stillAt, { input: audioIn(sound), output: audioOut(sound, 1) }, ["-maxrate", "7000k", "-bufsize", "14000k"]);
}

// A reel: `secs` long, over its own loop (beat.ts, a WAV cut to length: no fades, so it loops) or silent.
// The bitrate is capped: moving grain is expensive to encode and would triple the file for nothing the eye sees.
export function renderReel(slide: Slide, outDir: string, secs: number, stillAt: number, wav?: string): Promise<{ video?: string; still: string }> {
  const audio = wav ? { input: ["-i", wav], output: ["-map", "1:a", "-c:a", "aac", "-b:a", "256k"] } : { input: [], output: ["-an"] };
  // And to a size: the file is hosted on GitHub behind jsDelivr, which serves nothing over 20 MB, and
  // Instagram re-encodes every reel to about 3 Mbit/s anyway. 12 MB for a daily reel, 18 MB for the round-up.
  const kbps = Math.min(9000, Math.floor(((secs <= 36 ? 12 : 18) * 8000) / secs) - 256);
  return encodeAnimation(slide, outDir, secs, stillAt, audio, ["-maxrate", `${kbps}k`, "-bufsize", `${2 * kbps}k`]);
}
