// The guide as a narrated reel: "This week / This weekend in Lisbon & Porto", up to five nights, each
// told over the photo of the artist who plays it. It says nothing the guide post does not say: the nights,
// names, venues, days and sounds are the guide's own (Shotgun and Lux Frágil listings).
//   guideNights()   where the guide is prepared (the VPS, Shotgun opens there): picks the nights and finds
//                   each headliner's own photo. A night without its artist's photo is left out.
//   guideReel()     where reels are made (GitHub, the voice is there): script, narration, video.
// From the command line it only renders, it never publishes:
//   node src/guide-reel.ts out/<slug>/guide-reel.json [--out DIR] [--no-voice]
//   (that file is written by: node src/run.ts --slot pt-midday --format week --dry)
import fs from "node:fs";
import { inTurn } from "./nights.ts";
import path from "node:path";
import { z } from "zod";
import { PATHS } from "./config.ts";
import { downloadImage } from "./fetch.ts";
import { wikiPhoto } from "./library.ts";
import { shotgunPortrait, type EventDetails } from "./formats.ts";
import { askClaudeJson } from "./write.ts";
import { makeReel, type MadeReel } from "./reel.ts";
import { closeRenderer } from "./render.ts";
import type { ReelScript, WeekItem } from "./templates.ts";

export const GUIDE_REEL_NIGHTS = 5;
// photo: a hosted address (queue) or a file on this machine (dry run). credit: whose photo it is.
export type GuideNight = { date: string; day: string; time: string; city: string; venue: string; headliner: string; name: string; party?: string; genre: string; price?: string; pick: boolean; artistHandle?: string; venueHandle?: string; handles: string[]; photo: string; credit: string };
export type GuideReelData = { kind: "week" | "weekend"; label: string; total: number; nights: GuideNight[] };

const norm = (x = "") => x.replace(/[øØ]/g, "o").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
const cityOf = (e: { city: string }) => (e.city === "Porto" ? "Porto" : "Lisbon");

// Our picks first, then the other nights; one night per artist; both cities when both have a night with a photo.
// The photo is the headliner's own: their Wikipedia page's free photo (the page must be about music), else
// their portrait on their own Shotgun page, reached from this night's lineup. Never the flyer, never a stand-in.
export async function guideNights(items: WeekItem[], details: Map<string, EventDetails>, slug: string, max = GUIDE_REEL_NIGHTS): Promise<GuideNight[]> {
  const order = [...items.filter((e) => e.pick), ...items.filter((e) => !e.pick)].filter((e) => e.headliner?.trim());
  const out: GuideNight[] = [];
  const seen = new Set<string>();
  let tries = 0;
  for (const e of order) {
    if (out.length >= max || tries >= 14) break;
    const who = e.headliner!.trim(), c = cityOf(e), other = c === "Porto" ? "Lisbon" : "Porto";
    if (seen.has(norm(who))) continue;
    // Keep a place for the other city while it still has nights to offer.
    const left = order.slice(order.indexOf(e) + 1).some((x) => cityOf(x) === other && !seen.has(norm(x.headliner)));
    if (out.filter((n) => n.city === c).length >= max - 1 && !out.some((n) => n.city === other) && left) continue;
    seen.add(norm(who));
    tries++;
    const n = out.length + tries;
    let photo: string | undefined, credit = "";
    const wp = await wikiPhoto(who, "en", `${slug}-reel${n}`, true).catch(() => undefined);
    if (wp) [photo, credit] = [wp.file, wp.credit];
    else {
      const art = details.get(e.link ?? "")?.artists.find((a) => norm(a.name) && (norm(a.name).includes(norm(who)) || norm(who).includes(norm(a.name))));
      const img = art ? await shotgunPortrait(art.url).catch(() => undefined) : undefined;
      const file = img ? await downloadImage(img, `${slug}-reel${n}`, { w: 440, h: 440 }) : undefined; // portraits there are 500 px square
      if (file) [photo, credit] = [file, `${who} via Shotgun`];
    }
    if (!photo) continue;
    out.push({ date: e.date, day: e.day, time: e.time, city: c, venue: e.venue, headliner: who, name: e.name, party: e.party || undefined, genre: e.genre, price: e.price, pick: e.pick, handles: (e.handles ?? []).slice(0, 5), artistHandle: e.artistHandle, venueHandle: e.venueHandle, photo, credit });
  }
  const late = (n: GuideNight) => n.date + (n.time < "12" ? "z" : "") + n.time;
  return out.sort((a, b) => late(a).localeCompare(late(b)));
}

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekday = (iso: string) => WEEKDAY[new Date(`${iso}T12:00:00Z`).getUTCDay()];
const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

const Told = z.object({
  open: z.string().describe("the opening line, said over the title: 16 words at most, what kind of week it is, from these nights only"),
  nights: z.array(z.object({ n: z.number(), say: z.string().describe("one spoken sentence, 17 words at most") })),
});

// What the voice says. Claude gives it a storyteller's turn of phrase; every sentence is then checked against
// the night it tells (its day, its artist), and a plain sentence built from the listing stands in when one fails.
async function narrationOf(g: GuideReelData): Promise<{ open: string; nights: string[] }> {
  const T = g.kind === "weekend" ? "this weekend" : "this week";
  const plain = (n: GuideNight) => `${weekday(n.date)} in ${n.city}: ${n.headliner} at ${n.venue}.`;
  const base = { open: `${g.total} nights ${T} in Lisbon and Porto. These are the ones to know.`, nights: g.nights.map(plain) };
  const list = g.nights.map((n, i) => `${i + 1}. ${weekday(n.date)}, ${n.city}: ${n.name}${n.party ? ` ("${n.party}")` : ""} at ${n.venue}, from ${n.time}, ${n.genre.toLowerCase()}${n.price ? `, ${n.price}` : ""}${n.pick ? " [our pick]" : ""}. Headliner: ${n.headliner}`).join("\n");
  const r = await askClaudeJson(Told, `Write the narration of HARDMAG's guide Reel, "${T} in Lisbon & Porto" (${g.label}): about 30 seconds, one voice, a friend who knows the scene telling you where to be. Told, not read out: keen, warm, concrete.
- open: one line over the title. What kind of ${g.kind === "weekend" ? "weekend" : "week"} this is, judged only from the nights below.
- nights: one sentence per night, in this order, numbered as below. Each one says the day of the week by name, the headliner exactly as spelled, the venue and the city, and one true detail from its line (the sound, the party's name, the price, that it is our pick). Vary how the sentences begin. Never say a date as a number or a clock time.
Use only what is written below: no adjectives about how good an artist is that the listing does not support, no history, nothing invented. Never ask the listener anything and never tell them to follow, save, share or comment.

${list}`).catch(() => null);
  if (!r) return base;
  const nights = g.nights.map((n, i) => {
    const say = r.nights.find((x) => x.n === i + 1)?.say?.trim() ?? "";
    const ok = say && words(say) <= 19 && norm(say).includes(norm(n.headliner)) && say.includes(weekday(n.date)) && !/\?|\d{1,2}[:h]\d{2}/.test(say);
    if (!ok && say) console.log(`  [guide reel] line ${i + 1} replaced by the plain one: ${say}`);
    return ok ? say : plain(n);
  });
  const open = r.open?.trim() && words(r.open) <= 18 && !/\?/.test(r.open) ? r.open.trim() : base.open;
  return { open, nights };
}

export type MadeGuideReel = MadeReel & { caption: string; handles: string[]; slug: string; headline: string };

export async function guideReel(g: GuideReelData, o: { day: string; outDir: string; issue?: number; hashtags?: string[]; voice?: boolean; script?: ReelScript }): Promise<MadeGuideReel> {
  if (g.nights.length < 3) throw new Error("fewer than 3 nights with their artist's photo");
  const T = g.kind === "weekend" ? "This weekend" : "This week";
  const slug = `${o.day}-${g.kind === "weekend" ? "this-weekend" : "this-week"}-reel`;
  const photos: string[] = [];
  for (const [i, n] of g.nights.entries()) {
    const file = /^https?:/.test(n.photo) ? await downloadImage(n.photo, `${slug}-night${i}`) : n.photo;
    if (!file || !fs.existsSync(file)) throw new Error(`the photo of ${n.headliner} could not be fetched`);
    photos.push(file);
  }
  let script = o.script;
  if (!script) {
    const told = await narrationOf(g);
    script = {
      hook: [T, "in Lisbon", "& Porto"],
      facts: g.nights.map((n) => ({ key: n.day, tag: n.city.toUpperCase(), line: `${n.headliner} at ${n.venue}`, stage: "collage" as const })),
      say: { hook: told.open, facts: told.nights, end: "Every night, day by day, is on our page. Tickets on Shotgun." },
    };
  }
  const headline = `${T} in Lisbon & Porto, ${g.label}`;
  const made = await makeReel({
    post: { slug, kicker: `${T} · ${g.label}`, headline: `${T} in Lisbon & Porto`, highlight: ["Lisbon", "Porto"], body: g.nights.map((n) => `${n.day} · ${n.headliner} at ${n.venue}, ${n.city}`), issue: o.issue },
    photos, clips: g.nights.map((n) => `${n.party || n.name} · ${n.venue}, ${n.city} · ${n.genre.toLowerCase()}`), outDir: o.outDir, script, voice: o.voice, label: "Guide", lead: Math.max(0, g.nights.findIndex((n) => n.pick)), // the title stands over our first pick
  });
  // Caption: the nights of the reel, each account right after the name it belongs to (once each).
  const said = new Set<string>();
  const at = (h?: string) => (h && !said.has(h) && said.size < 20 ? (said.add(h), ` @${h}`) : "");
  const credits = [...new Set(g.nights.map((n) => n.credit))];
  const caption = `${headline}: ${g.nights.length} nights to know, sound on.\n\n${g.nights.map((n) => `${n.pick ? "★ " : ""}${n.day} · ${n.headliner}${at(n.artistHandle)} at ${n.venue}${at(n.venueHandle)}, ${n.city} · ${n.genre.toLowerCase()}`).join("\n")}\n\n${g.nights.some((n) => n.pick) ? "★ = our picks. " : ""}All ${g.total} nights, day by day, in the guide on our page. Tickets on Shotgun.\n\n📸 ${credits.join(" · ")}${o.hashtags?.length ? `\n\n${o.hashtags.slice(0, 6).map((t) => `#${t.replace(/^#/, "")}`).join(" ")}` : ""}`.slice(0, 2200);
  return { ...made, caption, handles: inTurn(g.nights.map((n) => n.handles), 20), slug, headline };
}

/* ---------- command line ---------- */
if (process.argv[1]?.endsWith("guide-reel.ts")) {
  const args = process.argv.slice(2);
  const file = args.find((a) => a.endsWith(".json"));
  if (!file) throw new Error("usage: node src/guide-reel.ts out/<slug>/guide-reel.json [--out DIR] [--no-voice]");
  const g = JSON.parse(fs.readFileSync(file, "utf8")) as GuideReelData;
  const outDir = args.includes("--out") ? args[args.indexOf("--out") + 1] : path.join(PATHS.out, "guide-reel");
  const day = path.basename(path.dirname(path.resolve(file))).slice(0, 10);
  const saved = path.join(outDir, `${day}-${g.kind === "weekend" ? "this-weekend" : "this-week"}-reel-reel.json`);
  const t0 = Date.now();
  const r = await guideReel(g, { day, outDir, voice: !args.includes("--no-voice"), script: fs.existsSync(saved) ? JSON.parse(fs.readFileSync(saved, "utf8")) : undefined });
  await closeRenderer();
  console.log(`reel: ${r.video}  ${r.secs.toFixed(1)} s, made in ${Math.round((Date.now() - t0) / 1000)} s\nsound: ${r.sound}\nvoice:\n  ${r.spoken.join("\n  ")}\n\ncaption:\n${r.caption}`);
}
