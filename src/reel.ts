// Reel prototype: renders a news post as a 15-second vertical video (templates.ts newsReel).
// Not part of the scheduler yet: nothing here publishes.
//   node src/reel.ts <source.json of a rendered post (out/<slug>/source.json)> [--photo FILE] [--out DIR]
import fs from "node:fs";
import path from "node:path";
import { newsReel, REEL_BEATS } from "./templates.ts";
import { renderAnimation } from "./video.ts";
import { closeRenderer } from "./render.ts";
import { prepareVertical } from "./photo.ts";
import { pickTrack } from "./music.ts";
import type { WrittenPost } from "./write.ts";

const args = process.argv.slice(2);
const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const file = args.find((a) => a.endsWith(".json"));
if (!file) throw new Error("usage: node src/reel.ts out/<slug>/source.json [--photo FILE] [--out DIR]");
const src = JSON.parse(fs.readFileSync(file, "utf8")) as { source: string; written: WrittenPost };
const w = src.written;
const outDir = opt("--out") ?? path.dirname(file);
const slug = path.basename(path.dirname(path.resolve(file)));
const photo = opt("--photo");
const imagePath = photo ? await prepareVertical(photo) : undefined;
const beat = 60 / 130;
const slide = newsReel({ slug, kicker: w.kicker, headline: w.headline, highlight: w.highlight, body: w.body, points: w.points, take: w.take, source: src.source, date: new Date(), imagePath }, beat);
// The cover is the frame at the end of the second bar: the whole headline over the photo.
const track = pickTrack([...w.people.map((x) => x.name), w.headline]);
const r = await renderAnimation(slide, outDir, track, REEL_BEATS, 8 * beat - 0.2);
await closeRenderer();
console.log(`reel: ${r.video ?? "(no ffmpeg: frames only)"}\ncover: ${r.still}${track ? `\nmusic: ${track.artist} – ${track.title}` : "\nmusic: none (no permitted track fits)"}`);
