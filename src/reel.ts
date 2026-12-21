// Reel: a post told as a narrated vertical video of about 30 seconds (templates.ts reel, voice.ts for the
// narration, beat.ts for the loop under it). Every scene lasts as long as its spoken sentence.
// makeReel() is what the scheduler uses (reel-slot.ts). From the command line it only renders, it never publishes:
//   node src/reel.ts out/<slug>/source.json --photo FILE      a post rendered on this machine
//   node src/reel.ts <queue key or slug>   [--photo FILE]    a post from state/queue.json (its own photo by default)
//   [--script FILE] use this script (JSON) instead of writing one   [--out DIR]   [--silent]   [--no-voice]
//   [--extras A,B]  more photos of the same story for the collages (a queue post looks for them itself)
//   [--clip FILE]   a video clip to play in the fact scenes (otherwise: our library, then Wikimedia Commons)
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { PATHS } from "./config.ts";
import { reel, reelScenes, reelLayouts, stackLines, REEL_MAX_FACTS, type ReelScript, type ReelFilm } from "./templates.ts";
import { renderReel } from "./video.ts";
import { closeRenderer } from "./render.ts";
import { prepareReelPhoto } from "./photo.ts";
import { loadQueue } from "./queue.ts";
import { writeReel, REEL_SIGN_OFF, type WrittenPost } from "./write.ts";
import { makeBeat } from "./beat.ts";
import { speak, mixNarration, VOICE, VOICE_2, VOICE_SPEED } from "./voice.ts";
import { downloadImage } from "./fetch.ts";
import { storyExtras } from "./cover.ts";
import { addDepth } from "./depth.ts";
import { cutFilm, findFootage, type Footage } from "./clips.ts";
import { nameKeys } from "./cover.ts";

export const REEL_BPM = 140;
const BEAT = 60 / REEL_BPM;

export type ReelPost = { slug: string; kicker: string; headline: string; highlight: string[]; body: string[]; points?: { title: string; text: string }[]; take?: string; issue?: number; source?: string };

// Without Claude: the headline as it breaks, the post's extra slides as facts.
function plainScript(p: ReelPost): ReelScript {
  const first = (t: string, n: number) => t.split(/(?<=[.!?])\s+/)[0].split(/\s+/).slice(0, n).join(" ");
  const facts = (p.points ?? []).slice(0, 3).map((x) => ({ key: x.title.split(/[,:]/)[0].split(/\s+/).slice(0, 2).join(" "), line: first(x.text, 13) }));
  return { hook: stackLines(p.headline), facts: facts.length ? facts : p.body.slice(0, 2).map((b, i) => ({ key: String(i + 1).padStart(2, "0"), line: first(b, 13) })), take: p.take ? first(p.take, 14) : undefined };
}

// What the voice says, scene by scene. A script written before narration existed is read from its screens.
function narration(s: ReelScript, p: ReelPost): string[] {
  const n = reelScenes({ ...s, timing: undefined }).filter((x) => x.kind === "fact").length;
  const say = s.say ?? { hook: p.body[0] ?? p.headline, facts: s.facts.map((f) => f.line), take: s.take, end: REEL_SIGN_OFF };
  return [say.hook, ...s.facts.slice(0, n).map((f, i) => say.facts[i] ?? f.line), ...(s.take ? [say.take || s.take] : []), say.end || REEL_SIGN_OFF];
}

// A second cutting for the collages: the story's opening sentence when it is short, or its first clause.
// Never a sentence cut off in the middle.
function lede(text = ""): string[] {
  const count = (t: string) => t.trim().split(/\s+/).length;
  const first = text.split(/(?<=[.!?])\s+/)[0]?.trim() ?? "";
  if (!first) return [];
  if (count(first) <= 16) return [first.replace(/[.]$/, "")];
  const parts = first.split(/,\s+/);
  let clause = parts[0];
  for (const p of parts.slice(1)) if (count(`${clause}, ${p}`) <= 16) clause = `${clause}, ${p}`; else break;
  return count(clause) >= 6 && count(clause) <= 16 ? [clause] : [];
}

// film: the footage that plays in it, one line per clip (what it is and whose), for the editor and the caption.
export type MadeReel = { video?: string; still: string; script: ReelScript; secs: number; spoken: string[]; sound: "narrated" | "loop" | "silent"; film: { credit: string; why: string }[] };

export async function makeReel(o: {
  post: ReelPost;
  photo?: string; // the story's photo (the same one its post went out with)
  photos?: string[]; // a round-up: one per fact, in order
  extras?: string[]; // more photos of this same story (cover.ts storyExtras), for the fact scenes' collages
  clips?: string[]; // a round-up: each story's own headline, shown as a cutting next to its photo
  footage?: Footage; // film of this story's subject (clips.ts): it plays in one or two of the fact scenes
  footages?: (Footage | undefined)[]; // a round-up: film per story, in order
  outDir: string;
  script?: ReelScript;
  voice?: boolean; // default true
  silent?: boolean;
  label?: string;
  lead?: number; // a round-up: whose photo stands behind the title (templates.ts)
}): Promise<MadeReel> {
  const { post } = o;
  fs.mkdirSync(o.outDir, { recursive: true });
  const script: ReelScript = { ...(o.script ?? (await writeReel(post).catch((e) => (console.warn(`  [reel] ${(e as Error).message}`), null))) ?? plainScript(post)) };
  script.timing = undefined;
  script.voice = undefined;
  const base = reelScenes(script);

  // Narration first: its length sets the length of every scene.
  let lines: { file: string; at: number }[] = [];
  let spoken: string[] = [];
  if (o.voice !== false && !o.silent) {
    try {
      // Delivery: the opening a touch faster, our take slower so it lands. The second presenter says the take,
      // and takes every other story of a round-up (two voices trading stories, as on the radio).
      // The storyteller voice gets a feeling per scene instead: keen on the opening, a touch calmer on the facts
      // so the words stay clear, level on our take so it reads as a judgement, warm on the sign-off.
      const pace = { hook: 1.03, fact: 1, take: 0.94, end: 0.97 }, feel = { hook: 0.85, fact: 0.78, take: 0.62, end: 0.6 };
      const texts = narration(script, post);
      let story = 0;
      const cast = base.map((sc, i) => {
        const n = sc.kind === "fact" ? story++ : -1;
        const second = VOICE_2 && (sc.kind === "take" || (Boolean(o.photos?.length) && n % 2 === 1));
        return { text: texts[i], voice: second ? VOICE_2 : VOICE, speed: +(VOICE_SPEED * pace[sc.kind]).toFixed(3), feel: feel[sc.kind] };
      });
      const said = await speak(cast, path.join(PATHS.tmp, "voice"), post.slug);
      // Lead-in before the voice and air after it, per kind of scene, then rounded up to whole beats.
      const lead = { hook: 0.3, fact: 0.25, take: 0.3, end: 0.45 }, tail = { hook: 0.2, fact: 0.2, take: 0.3, end: 1.5 }, floor = { hook: 6, fact: 6, take: 6, end: 8 };
      script.timing = base.map((sc, i) => Math.max(floor[sc.kind], Math.ceil((lead[sc.kind] + said[i].secs + tail[sc.kind]) / BEAT)));
      let at = 0;
      lines = base.map((sc, i) => {
        const start = at * BEAT + lead[sc.kind];
        at += script.timing![i];
        return { file: said[i].file, at: start };
      });
      spoken = said.map((x) => x.text);
      console.log(`  [voice] ${said[0]?.engine === "storyteller" ? "storyteller voice" : "plain voice"}, ${said.reduce((n, x) => n + x.secs, 0).toFixed(1)} s of speech`);
      script.voice = base.map((sc, i) => ({ at: lead[sc.kind], secs: +said[i].secs.toFixed(3) })); // the words on screen follow it
    } catch (e) {
      console.warn(`  [voice] no narration: ${(e as Error).message.slice(0, 200)}`);
      script.timing = undefined;
      script.voice = undefined;
    }
  }

  const window = o.photos?.length ? 1100 : undefined;
  const shots = (await Promise.all((o.photos?.length ? o.photos : o.photo ? [o.photo] : []).map((f) => prepareReelPhoto(f, window)))).filter((x) => x !== undefined);
  if (o.photos?.length && shots.length !== o.photos.length) throw new Error("a round-up photo could not be prepared");
  const extras = o.photos?.length || !shots.length ? [] : (await Promise.all((o.extras ?? []).slice(0, 3).map((f) => prepareReelPhoto(f)))).filter((x) => x !== undefined);
  const deep = await addDepth([...shots, ...extras]);
  if (deep) console.log(`  [reel] ${deep} photo${deep > 1 ? "s" : ""} with depth: the camera moves through ${deep > 1 ? "them" : "it"}`);
  const noise = await sharp({ create: { width: 256, height: 256, channels: 3, background: { r: 128, g: 128, b: 128 }, noise: { type: "gaussian", mean: 128, sigma: 26 } } }).greyscale().png().toBuffer();
  // Film: each clip is cut to the length of its scene. A single story gives it one scene, two when there are
  // three facts (the ones that name who is on film first); the quote and the counting number keep their own staging.
  const facts = script.facts.slice(0, REEL_MAX_FACTS), staging = reelLayouts(facts), timedScenes = reelScenes(script);
  const factSecs = timedScenes.filter((x) => x.kind === "fact").map((x) => x.beats * BEAT);
  const films: (ReelFilm | undefined)[] = facts.map(() => undefined);
  const film: MadeReel["film"] = [];
  const free = facts.map((_, i) => i).filter((i) => staging[i] === "collage" || staging[i] === "split");
  if (o.footages?.length) {
    for (const i of free) { const f = o.footages[i]; if (f && (films[i] = cutFilm(f, factSecs[i], `${post.slug}-film${i}`))) film.push({ credit: f.credit, why: f.why }); }
  } else if (o.footage) {
    const named = (i: number) => Number(nameKeys(o.footage!.shows).some((k) => `${facts[i].key} ${facts[i].line} ${script.say?.facts[i] ?? ""}`.replace(/[^a-z0-9]/gi, "").toLowerCase().includes(k)));
    const taken: [number, number][] = [];
    for (const i of [...free].sort((a, b) => named(b) - named(a) || a - b).slice(0, facts.length >= 3 ? 2 : 1)) films[i] = cutFilm(o.footage, factSecs[i], `${post.slug}-film${i}`, taken);
    if (films.some(Boolean)) film.push({ credit: o.footage.credit, why: o.footage.why });
  }
  if (film.length) console.log(`  [reel] film in ${films.filter(Boolean).length} scene${films.filter(Boolean).length > 1 ? "s" : ""}: ${film.map((f) => f.why).join("; ")}`);
  const slide = reel({ lead: o.lead, films, slug: post.slug, kicker: post.kicker, highlight: post.highlight, issue: post.issue, date: new Date(), script, photo: o.photos?.length ? undefined : shots[0], extras, clips: o.clips ?? [post.headline, ...lede(post.body[0])], source: post.source, photos: o.photos?.length ? shots : undefined, grain: `data:image/png;base64,${noise.toString("base64")}`, bpm: REEL_BPM, label: o.label });
  const scenes = reelScenes(script);
  const secs = scenes.reduce((n, s) => n + s.beats, 0) * BEAT;
  let wav = o.silent ? undefined : makeBeat(path.join(PATHS.tmp, `${post.slug}-reel.wav`), REEL_BPM, scenes, post.slug);
  if (wav && lines.length) wav = mixNarration(wav, lines, path.join(PATHS.tmp, `${post.slug}-reel-mix.wav`), secs);
  // The cover is the hook just before the first cut: the whole headline over the photo.
  const r = await renderReel(slide, o.outDir, secs, scenes[0].beats * BEAT - 0.1, wav);
  fs.writeFileSync(path.join(o.outDir, `${post.slug}-reel.json`), JSON.stringify(script, null, 2) + "\n");
  for (const f of films) if (f) fs.rmSync(f.dir, { recursive: true, force: true });
  return { ...r, script, secs, spoken, film, sound: !wav ? "silent" : lines.length ? "narrated" : "loop" };
}

/* ---------- command line ---------- */
if (path.basename(process.argv[1] ?? "") === "reel.ts") {
  const args = process.argv.slice(2);
  const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const ref = args.find((a, i) => !a.startsWith("--") && !["--photo", "--script", "--out", "--extras", "--clip"].includes(args[i - 1] ?? ""));
  if (!ref) throw new Error("usage: node src/reel.ts <out/<slug>/source.json | queue key | slug> [--photo FILE] [--script FILE] [--out DIR] [--silent] [--no-voice]");
  let post: ReelPost, photo = opt("--photo"), extras = opt("--extras")?.split(",").filter(Boolean);
  if (ref.endsWith(".json")) {
    const w = (JSON.parse(fs.readFileSync(ref, "utf8")) as { written: WrittenPost }).written;
    post = { slug: path.basename(path.dirname(path.resolve(ref))), kicker: w.kicker, headline: w.headline, highlight: w.highlight, body: w.body, points: w.points, take: w.take };
  } else {
    const queue = loadQueue();
    const item = queue.find((i) => i.article?.slug === ref) ?? queue.filter((i) => i.key === ref).pop(); // a slot can hold a turned-down post and its replacement
    if (!item?.article) throw new Error(`no post "${ref}" in the queue`);
    const a = item.article;
    post = { slug: a.slug, kicker: a.kicker, headline: a.headline, highlight: a.highlight ?? [], body: a.body, points: a.points, take: item.caption?.match(/^Our take: (.+)$/m)?.[1], issue: a.issue, source: a.source };
    photo ??= a.image ? await downloadImage(a.image, `${a.slug}-reel-src`) : undefined; // the photo the post itself went out with
    extras ??= photo ? await storyExtras({ slug: a.slug, sourceUrl: a.sourceUrl, subjects: a.highlight ?? [], main: photo }) : [];
  }
  const outDir = opt("--out") ?? path.join(PATHS.out, post.slug);
  const scriptFile = opt("--script") ?? path.join(outDir, `${post.slug}-reel.json`);
  const script: ReelScript | undefined = fs.existsSync(scriptFile) ? JSON.parse(fs.readFileSync(scriptFile, "utf8")) : undefined;
  const t0 = Date.now();
  // --clip FILE: a clip to try (yours to use or not); without it the library and Commons are asked.
  const footage: Footage | undefined = opt("--clip") ? { file: path.resolve(opt("--clip")!), shows: post.highlight[0] ?? "", label: "Footage", credit: "Film: test clip", why: "given on the command line" } : await findFootage(post.highlight);
  const r = await makeReel({ post, photo, extras, footage, outDir, script, silent: args.includes("--silent"), voice: !args.includes("--no-voice") });
  await closeRenderer();
  console.log(`reel: ${r.video ?? "(no ffmpeg: frames only)"}  ${r.secs.toFixed(1)} s, made in ${Math.round((Date.now() - t0) / 1000)} s\ncover: ${r.still}\nscript: ${path.join(outDir, `${post.slug}-reel.json`)}\nsound: ${r.sound}${r.film.length ? `\nfilm: ${r.film.map((f) => `${f.why} (${f.credit})`).join("; ")}` : ""}${r.spoken.length ? `\nvoice:\n  ${r.spoken.join("\n  ")}` : ""}`);
}
