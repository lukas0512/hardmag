// The reel slots of the schedule (queue.ts SLOT_TIMES):
//   pt-reel  every day     the day's strongest story, told again as a narrated reel of about 30 seconds;
//                          the day a guide goes out, the guide itself (this week / this weekend), night by night
//   pt-reel2 every day     the next strongest news story, in the evening; none good enough, no reel
//   pt-week  Sundays       the week in club culture: the 5 stories that mattered, each with its own photo
// A reel only retells posts that already passed the editor and the fact checks, with the photo that post
// went out with: nothing new is claimed here, and no story is shown under another story's picture.
import fs from "node:fs";
import path from "node:path";
import { BRAND, PATHS, ROOT } from "./config.ts";
import { loadQueue, saveQueue, slotTime, validate, type QueueItem } from "./queue.ts";
import { writeQueueReport } from "./queue-status.ts";
import { hostImage } from "./publish.ts";
import { downloadImage } from "./fetch.ts";
import { storyExtras } from "./cover.ts";
import { inTurn } from "./nights.ts";
import { makeReel, type ReelPost } from "./reel.ts";
import { guideReel } from "./guide-reel.ts";
import { findFootage } from "./clips.ts";
import { closeRenderer } from "./render.ts";
import { writeRoundup, outletCount } from "./write.ts";
import { loadState } from "./state.ts";
import type { ReelScript } from "./templates.ts";

const REEL_MIN_HEAT = Number(process.env.REEL_MIN_HEAT ?? 6);
const takeOf = (i: QueueItem) => i.caption.match(/^Our take: (.+)$/m)?.[1];
// News people act on: the reels about a CDJ firmware and about drug tests are the two that travelled furthest.
const USEFUL = /^(GEAR|NIGHTLIFE POLICY)$/;
const strength = (i: QueueItem) => (i.article.heat ?? 5) * 10 + (i.article.quality ? i.article.quality.interest + i.article.quality.hook : 12) + (i.article.beat === "pt" ? 6 : 0) + (i.kind === "spotlight" ? -15 : 0) + (USEFUL.test(i.article.kicker) ? 8 : 0);
const reach = (i: QueueItem): number => {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, "state", "performance.json"), "utf8"))[i.igMediaId ?? ""];
    return p ? (p.reach ?? 0) + 5 * ((p.likes ?? 0) + 3 * (p.comments ?? 0) + 4 * (p.shares ?? 0) + 3 * (p.saves ?? 0)) : 0;
  } catch {
    return 0;
  }
};

function empty(q: QueueItem[], day: string, slot: string, why: string) {
  if (process.argv.includes("--dry")) return console.log(`reel: nothing to make (${why})`);
  const key = `${day}-${slot}`;
  if (q.some((i) => i.key === key && i.status !== "failed")) return;
  q.push({
    key, day, slot, at: slotTime(day, slot).toISOString(), status: "skipped", preparedAt: new Date().toISOString(),
    headline: `(no reel: ${why})`, kind: "reel", urls: [], caption: "", handles: [], checks: [], error: why,
    article: { slug: key, kicker: "", headline: "", highlight: [], standfirst: "", body: [], source: BRAND.name, sourceUrl: "", hashtags: [] },
    posted: { id: `empty-${key}`, url: "", title: "", headline: "", source: BRAND.name, slug: key },
  });
  saveQueue(q);
  writeQueueReport();
  console.log(`reel: nothing to make (${why})`);
}

// Whose film it is goes in the caption too (a free licence asks for it, and so does good manners).
const filmCredit = (made: Awaited<ReturnType<typeof makeReel>>) => (made.film.length ? `\n\n🎥 ${[...new Set(made.film.map((f) => f.credit.replace(/^Film: /, "")))].join(" · ")}` : "");

async function enqueueReel(day: string, slot: string, made: Awaited<ReturnType<typeof makeReel>>, o: { film?: string; headline: string; caption: string; handles: string[]; article: QueueItem["article"]; id: string; photoOf?: string }, withInstagram: boolean) {
  if (!made.video) throw new Error("the reel has no video (ffmpeg missing?)");
  if (made.sound !== "narrated") throw new Error("the reel has no narration: not publishing it without its voice");
  const cover = await hostImage(made.still);
  const videoUrl = await hostImage(made.video);
  const item: QueueItem = {
    key: `${day}-${slot}`, day, slot, at: slotTime(day, slot).toISOString(), status: "ready", preparedAt: new Date().toISOString(),
    headline: o.headline, kind: "reel", urls: [cover], videoUrl, caption: o.caption, handles: o.handles, article: o.article,
    posted: { id: o.id, url: o.article.sourceUrl, title: o.headline, headline: o.headline, source: BRAND.name, slug: o.article.slug },
    checks: [], photoOf: o.photoOf, spoken: made.spoken, plainVoice: made.engine === "plain" || undefined, film: o.film,
  };
  try {
    item.checks = await validate(item, withInstagram);
    for (const c of item.checks) console.log(`  ✓ ${c}`);
  } catch (e) {
    item.status = "failed";
    item.error = (e as Error).message.slice(0, 300);
    console.error(`  ✗ validation failed: ${item.error}`);
  }
  const q = loadQueue().filter((i) => !(i.key === item.key && i.status === "ready"));
  q.push(item);
  saveQueue(q);
  writeQueueReport();
  console.log(`  ${item.status === "ready" ? "✓ queued" : "✗ not queued"} for ${item.at.slice(0, 16).replace("T", " ")} UTC (${item.key}), ${made.secs.toFixed(0)} s`);
}

// Same story told by two posts (a follow-up, a second outlet): keep the stronger one.
function distinct(items: QueueItem[]): QueueItem[] {
  const kept: QueueItem[] = [];
  for (const i of items) {
    const pair = outletCount([...kept, i].map((x, n) => ({ id: String(n), source: String(n), title: x.article.headline }) as any));
    if ((pair.get(String(kept.length)) ?? 1) > 1 || kept.some((k) => k.article.sourceUrl && k.article.sourceUrl === i.article.sourceUrl)) continue;
    kept.push(i);
  }
  return kept;
}

export async function prepareReelSlot(day: string, slot: string, dry = false) {
  const q = loadQueue();
  const at = slotTime(day, slot).getTime();
  const withInstagram = !dry && Boolean(process.env.IG_USER_ID && process.env.IG_ACCESS_TOKEN);
  // Told already, or turned down by the editor on Telegram (🔁): never the same story twice.
  const told = new Set(q.filter((i) => i.kind === "reel" && (i.approval === "rejected" || (i.status !== "failed" && i.status !== "skipped"))).map((i) => i.posted.id));
  const usable = (i: QueueItem) => ["news", "tip", "spotlight"].includes(i.kind) && Boolean(i.article?.image) && Boolean(i.article.headline) && i.status === "posted"; // only what is already out: its article is on the site and nobody turned it down
  const outDir = path.join(PATHS.out, `${day}-${slot}`);

  if (slot === "pt-reel" || slot === "pt-reel2") {
    // The day a guide goes out (Monday "This week", Friday for Thursday night's "This weekend") the reel is the
    // guide: its nights, each over its own artist's photo (guide-reel.ts). If it cannot be made, the day's story.
    const guide = slot !== "pt-reel" ? undefined : q.filter((i) => i.kind === "agenda" && i.article?.guide && ["ready", "posted", "manual"].includes(i.status) && at - Date.parse(i.at) < 26 * 36e5 && Date.parse(i.at) < at && !told.has(`reel-${i.article.slug}`)).pop();
    if (guide) {
      try {
        const g = guide.article.guide!;
        console.log(`reel of the day: the guide (${guide.headline}), ${g.nights.length} nights`);
        const made = await guideReel(g, { day, outDir, issue: guide.article.issue, hashtags: guide.article.hashtags });
        await closeRenderer();
        console.log(`  voice:\n    ${made.spoken.join("\n    ")}`);
        if (dry) return console.log(`  dry run: ${made.video}`);
        await enqueueReel(day, slot, made, { headline: made.headline, caption: made.caption, handles: made.handles, article: { ...guide.article, guide: undefined, slug: made.slug, slot }, id: `reel-${guide.article.slug}`, photoOf: `${g.nights.length} nights, each with its own headliner's photo (${[...new Set(g.nights.map((n) => n.credit))].join("; ")})` }, withInstagram);
        return;
      } catch (e) {
        console.warn(`  guide reel not made (${(e as Error).message.slice(0, 160)}): the day's story instead`);
      }
    }
    // The last two days' reels: a follow-up of a story we just told is not another reel.
    const reels = distinct(q.filter((i) => i.kind === "reel" && i.article?.headline && ["ready", "posted"].includes(i.status) && Math.abs(at - Date.parse(i.at)) < 48 * 36e5));
    // The last day's posts: published in the 26 h before the reel's time.
    const pool = q.filter(usable).filter((i) => at - Date.parse(i.at) < 26 * 36e5 && Date.parse(i.at) < at).filter((i) => !told.has(`reel-${i.article.slug}`)).filter((i) => !reels.length || distinct([...reels, i]).includes(i)).sort((a, b) => strength(b) - strength(a));
    const minHeat = slot === "pt-reel2" ? REEL_MIN_HEAT - 1 : REEL_MIN_HEAT; // solid news is enough for the second one
    const pick = pool.find((i) => i.kind !== "spotlight" && (i.article.heat ?? 5) >= minHeat) ?? (slot === "pt-reel" ? pool.find((i) => i.kind === "spotlight") : undefined); // the second reel is news or nothing
    if (!pick) return empty(q, day, slot, `no story at heat ${minHeat}+ with a photo in the last day`);
    const a = pick.article;
    console.log(`reel of the day: ${a.headline} (heat ${a.heat ?? "?"}, ${pick.kind})`);
    const photo = await downloadImage(a.image!, `${a.slug}-reel-src`);
    if (!photo) return empty(q, day, slot, "the story's photo could not be fetched");
    const post: ReelPost = { slug: a.slug, kicker: a.kicker, headline: a.headline, highlight: a.highlight ?? [], body: a.body, points: a.points, take: takeOf(pick), issue: a.issue, source: a.source, sound: a.sound };
    const extras = await storyExtras({ slug: a.slug, sourceUrl: a.sourceUrl, subjects: a.highlight ?? [], main: photo });
    const footage = await findFootage(a.highlight ?? []);
    const made = await makeReel({ post, photo, extras, footage, outDir });
    await closeRenderer();
    console.log(`  voice:\n    ${made.spoken.join("\n    ")}`);
    if (dry) return console.log(`  dry run: ${made.video}`);
    // Its own opening line: the caption of a post is how we recognise that post on Instagram (handoff.ts).
    const caption = `The story in ${Math.round(made.secs / 5) * 5} seconds, sound on.\n\n${pick.caption}${filmCredit(made)}`.slice(0, 2200);
    await enqueueReel(day, slot, made, { film: made.film.map((f) => f.why).join("; ") || undefined, headline: a.headline, caption, handles: pick.handles, article: { ...a, slot }, id: `reel-${a.slug}`, photoOf: [pick.photoOf, extras.length ? `+ ${extras.length} more photo${extras.length > 1 ? "s" : ""} of the same story` : ""].filter(Boolean).join(" ") || undefined }, withInstagram);
    return;
  }

  // pt-week: what we published in the 7 days before, the strongest first.
  const week = distinct(q.filter(usable).filter((i) => i.kind !== "spotlight" && i.status === "posted" && at - Date.parse(i.at) < 7 * 864e5).sort((a, b) => strength(b) + Math.min(40, reach(b) / 50) - strength(a) - Math.min(40, reach(a) / 50))).slice(0, 12);
  if (week.length < 3) return empty(q, day, slot, "fewer than 3 stories this week");
  const from = new Date(at - 6 * 864e5), to = new Date(at);
  const span = `${from.getUTCDate()} ${from.toLocaleString("en", { month: "short", timeZone: "UTC" })} – ${to.getUTCDate()} ${to.toLocaleString("en", { month: "short", timeZone: "UTC" })}`;
  const r = await writeRoundup(week.map((i) => ({ headline: i.article.headline, standfirst: i.article.standfirst, beat: i.article.beat, heat: i.article.heat, reach: reach(i) || undefined })), span);
  if (!r) throw new Error("the round-up script could not be written");
  const order = r.order.length ? r.order : r.stories.map((s) => s.n);
  const told5 = order.map((n) => r.stories.find((s) => s.n === n)).filter((s) => s !== undefined);
  // A story without its photo is left out: no story is told over another story's picture.
  const rows: { item: QueueItem; s: (typeof told5)[number]; photo: string }[] = [];
  for (const s of told5) {
    const item = week[s.n - 1];
    const photo = item && (await downloadImage(item.article.image!, `${item.article.slug}-week-src`));
    if (item && photo) rows.push({ item, s, photo });
    else console.log(`  left out (no photo): ${item?.article.headline ?? s.n}`);
  }
  if (rows.length < 3) return empty(q, day, slot, "fewer than 3 stories with their own photo");
  const slug = `${day}-the-week-in-club-culture`;
  const script: ReelScript = {
    hook: ["The week", "in club", "culture"],
    facts: rows.map((x) => ({ key: x.s.key, line: x.s.line })),
    say: { hook: r.open, facts: rows.map((x) => x.s.say), end: "And that was the week." },
  };
  const issue = loadState().posted.length + 1;
  const post: ReelPost = { slug, kicker: `The week · ${span}`, headline: "The week in club culture", highlight: ["club culture"], body: rows.map((x) => x.s.line), issue };
  // Film per story: only from our own library here (asking Commons about ten names would take minutes).
  const footages = await Promise.all(rows.map((x) => findFootage(x.item.article.highlight ?? [], false)));
  const made = await makeReel({ post, footages, photos: rows.map((x) => x.photo), clips: rows.map((x) => x.item.article.headline), outDir, script, label: "Weekly" });
  await closeRenderer();
  console.log(`  voice:\n    ${made.spoken.join("\n    ")}`);
  if (dry) return console.log(`  dry run: ${made.video}`);
  const handles = inTurn(rows.map((x) => x.item.handles), 18); // everybody in the five stories, story by story
  const tags = [...new Set(rows.flatMap((x) => x.item.article.hashtags))].slice(0, 6);
  const caption = `The week in club culture, ${span}. Sound on.\n\n${rows.map((x, n) => `${n + 1}. ${x.item.article.headline}`).join("\n")}${handles.length ? `\n\n${handles.map((h) => `@${h}`).join(" ")}` : ""}\n\nEvery story in full → ${BRAND.site.replace(/^https?:\/\//, "").replace(/\/$/, "")} (link in bio)${filmCredit(made)}\n\n${tags.map((t) => `#${t}`).join(" ")}`;
  await enqueueReel(day, slot, made, {
    film: made.film.map((f) => f.why).join("; ") || undefined, headline: `The week in club culture, ${span}`, caption, handles,
    article: { slug, kicker: "THE WEEK", headline: "The week in club culture", highlight: ["club culture"], standfirst: rows.map((x) => x.item.article.headline).join(" · "), body: rows.map((x) => x.s.say), source: BRAND.name, sourceUrl: BRAND.site, image: rows[0].item.article.image, hashtags: tags, issue, slot },
    id: `week-${day}`, photoOf: `${rows.length} stories, each with the photo its own post went out with`,
  }, withInstagram);
}

// node src/reel-slot.ts <day> <pt-reel|pt-reel2|pt-week> [--dry]
if (process.argv[1]?.endsWith("reel-slot.ts")) {
  const [day, slot] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (!day || !slot) throw new Error("usage: node src/reel-slot.ts <YYYY-MM-DD> <pt-reel|pt-week> [--dry]");
  await prepareReelSlot(day, slot, process.argv.includes("--dry"));
  // No process.exit() here: the speech engine's native threads abort the process (exit 134) when it is cut
  // short, and the scheduler would read a finished reel as a failed run. The script ends on its own.
}
