// Reel: a post told as a 17-second vertical video (templates.ts reel, beat.ts for the sound).
// Not part of the scheduler yet: nothing here publishes.
//   node src/reel.ts out/<slug>/source.json --photo FILE      a post rendered on this machine
//   node src/reel.ts <queue key or slug>   --photo FILE      a post from state/queue.json
//   [--script FILE] use this script (JSON: hook, facts, take) instead of writing one   [--out DIR]   [--silent]
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { PATHS } from "./config.ts";
import { reel, reelScenes, stackLines, type ReelScript } from "./templates.ts";
import { renderReel } from "./video.ts";
import { closeRenderer } from "./render.ts";
import { prepareReelPhoto } from "./photo.ts";
import { loadQueue } from "./queue.ts";
import { writeReel, type WrittenPost } from "./write.ts";
import { makeBeat } from "./beat.ts";

export const REEL_BPM = 140;

type Post = { slug: string; kicker: string; headline: string; highlight: string[]; body: string[]; points?: { title: string; text: string }[]; take?: string; issue?: number };

const args = process.argv.slice(2);
const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const ref = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1]?.startsWith("--") !== true) ?? args[0];
if (!ref || ref.startsWith("--")) throw new Error("usage: node src/reel.ts <out/<slug>/source.json | queue key | slug> [--photo FILE] [--script FILE] [--out DIR] [--silent]");

function load(): Post {
  if (ref.endsWith(".json")) {
    const w = (JSON.parse(fs.readFileSync(ref, "utf8")) as { written: WrittenPost }).written;
    return { slug: path.basename(path.dirname(path.resolve(ref))), kicker: w.kicker, headline: w.headline, highlight: w.highlight, body: w.body, points: w.points, take: w.take };
  }
  const queue = loadQueue();
  const item = queue.find((i) => i.article?.slug === ref) ?? queue.filter((i) => i.key === ref).pop(); // a slot can hold a turned-down post and its replacement
  if (!item?.article) throw new Error(`no post "${ref}" in the queue`);
  const a = item.article;
  return { slug: a.slug, kicker: a.kicker, headline: a.headline, highlight: a.highlight ?? [], body: a.body, points: a.points, take: item.caption?.match(/^Our take: (.+)$/m)?.[1], issue: a.issue };
}

// Without Claude: the headline as it breaks, the post's extra slides as facts.
function plainScript(p: Post): ReelScript {
  const first = (t: string, n: number) => t.split(/(?<=[.!?])\s+/)[0].split(/\s+/).slice(0, n).join(" ");
  const facts = (p.points ?? []).slice(0, 3).map((x) => ({ key: x.title.split(/[,:]/)[0].split(/\s+/).slice(0, 2).join(" "), line: first(x.text, 13) }));
  return { hook: stackLines(p.headline), facts: facts.length ? facts : p.body.slice(0, 2).map((b, i) => ({ key: String(i + 1).padStart(2, "0"), line: first(b, 13) })), take: p.take ? first(p.take, 14) : undefined };
}

const post = load();
const outDir = opt("--out") ?? path.join(PATHS.out, post.slug);
fs.mkdirSync(outDir, { recursive: true });
const scriptFile = opt("--script") ?? path.join(outDir, `${post.slug}-reel.json`);
let script: ReelScript | undefined = fs.existsSync(scriptFile) ? JSON.parse(fs.readFileSync(scriptFile, "utf8")) : undefined;
if (!script) {
  script = (await writeReel(post).catch((e) => (console.warn(`  [reel] ${(e as Error).message}`), null))) ?? plainScript(post);
  fs.writeFileSync(scriptFile, JSON.stringify(script, null, 2) + "\n");
}
const photoFile = opt("--photo");
const photo = photoFile ? await prepareReelPhoto(photoFile) : undefined;
const noise = await sharp({ create: { width: 256, height: 256, channels: 3, background: { r: 128, g: 128, b: 128 }, noise: { type: "gaussian", mean: 128, sigma: 26 } } }).greyscale().png().toBuffer();
const slide = reel({ slug: post.slug, kicker: post.kicker, highlight: post.highlight, issue: post.issue, date: new Date(), script, photo, grain: `data:image/png;base64,${noise.toString("base64")}`, bpm: REEL_BPM });
const scenes = reelScenes(script);
const beat = 60 / REEL_BPM;
const secs = scenes.reduce((n, s) => n + s.beats, 0) * beat;
const wav = args.includes("--silent") ? undefined : makeBeat(path.join(PATHS.tmp, `${post.slug}-reel.wav`), REEL_BPM, scenes, post.slug);
// The cover is the hook just before the first cut: the whole headline over the photo.
const r = await renderReel(slide, outDir, secs, 8 * beat - 0.1, wav);
await closeRenderer();
console.log(`reel: ${r.video ?? "(no ffmpeg: frames only)"}  ${secs.toFixed(1)} s\ncover: ${r.still}\nscript: ${scriptFile}\nsound: ${wav ? "own loop (beat.ts)" : "silent"}`);
