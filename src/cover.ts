// Which photo goes on a cover. One rule: the cover shows who or what the headline is about, or it has no
// photo at all. A photo is never chosen because it is the biggest one on the page.
//
// What went wrong before (December 2026): the picker took the largest image inside the article's HTML.
// On NiT that is the thumbnail of a *related* story (a bar on a Fatboy Slim post, an easyJet strike on a
// train strike), and on line-up pages it could be any of the artists. The fallback then took the first of
// three people in the story who had a Wikipedia photo, whoever they were.
//
// Order now:
//   1. the photo the source declares as this article's own (JSON-LD primary image, og:image, feed image),
//      unless its file name or alt text names somebody else in the story and not the headline's subject;
//   2. a photo inside the article that names the subject (file name, alt text or caption);
//   3. when the page declares nothing: the article's lead photo (top of the text, not a link to another story);
//   4. nothing: the caller then tries the subject's own Wikipedia photo, and after that a type-only cover.
import path from "node:path";
import fs from "node:fs";
import { imageSize } from "image-size";
import sharp from "sharp";
import { downloadImage, upgradeUrl, fetchArticle, type ArticleImage } from "./fetch.ts";
import { wikiPhoto } from "./library.ts";

export type CoverPick = { file: string; why: string; shows?: string };

const norm = (s = "") => s.replace(/[øØ]/g, "o").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
// Words too common to identify anybody on their own ("records", "festival", "lisbon").
const COMMON = new Set(["records", "recordings", "festival", "festivals", "official", "music", "presents", "lisbon", "lisboa", "porto", "london", "berlin", "techno", "house", "club", "clube", "project", "sound", "sounds", "system", "collective", "live", "radio", "studio", "studios", "events", "group", "orchestra", "brothers", "sisters", "warehouse"]);

// The ways a name can show up in a file name or alt text: whole ("emanuelsatie"), or its most telling word ("satie").
export function nameKeys(name: string): string[] {
  const whole = norm(name);
  const words = name.replace(/[øØ]/g, "o").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 5 && !COMMON.has(w));
  const longest = words.sort((a, b) => b.length - a.length)[0];
  return [...new Set([whole.length >= 4 ? whole : "", longest ?? ""].filter(Boolean))];
}
const mentions = (hay: string, name: string) => nameKeys(name).some((k) => hay.includes(k));

// The names the cover may show: people of the story named in the headline (the highlighted one first).
// A headline that names nobody from the list falls back to the story's most central name.
export function coverSubjects(headline: string, highlight: string[], people: { name: string }[]): string[] {
  const h = norm(headline), hl = norm(highlight.join(" "));
  const inHead = people.map((p) => p.name).filter((n) => n && nameKeys(n).some((k) => h.includes(k)));
  const ordered = [...inHead].sort((a, b) => Number(mentions(hl, b)) - Number(mentions(hl, a)));
  return ordered.length ? ordered : people.slice(0, 1).map((p) => p.name);
}

// Who a photo is of, going by what its publisher wrote about it (file name, alt text, caption).
// "subject": it names someone the cover may show. "other": it names someone else in the story and nobody
// the cover may show. "unknown": it names nobody we know (a hash for a file name, no alt text).
export function whoIsIn(evidence: string, subjects: string[], others: string[]): { verdict: "subject" | "other" | "unknown"; name?: string } {
  let hay = evidence;
  try { hay = decodeURIComponent(evidence); } catch {}
  hay = norm(hay);
  const s = subjects.find((n) => mentions(hay, n));
  if (s) return { verdict: "subject", name: s };
  const o = others.find((n) => mentions(hay, n));
  return o ? { verdict: "other", name: o } : { verdict: "unknown" };
}

const fileOf = (url: string) => {
  try { return path.basename(new URL(url).pathname); } catch { return url; }
};

async function fetchBiggest(url: string, name: string): Promise<string | undefined> {
  for (const u of upgradeUrl(url.replace(/&amp;/g, "&"))) {
    const file = await downloadImage(u, name);
    if (!file) continue;
    const { width = 0, height = 0 } = imageSize(fs.readFileSync(file));
    if (width / height > 2.2 || height / width > 2) return; // banners and strips
    return file;
  }
}

export async function pickCover(o: {
  slug: string;
  subjects: string[]; // names the cover may show (coverSubjects)
  others?: string[]; // everybody else named in the story
  declared?: (string | undefined)[]; // the article's own image, as the source declares it, best first
  images?: ArticleImage[]; // photos inside the article text
  strict?: boolean; // accept only a photo that names a subject (spotlights: the artist or nothing)
}): Promise<CoverPick | undefined> {
  const others = (o.others ?? []).filter((n) => !o.subjects.includes(n));
  const declared = [...new Set(o.declared?.filter((u): u is string => Boolean(u)) ?? [])];
  let n = 0, refused = false;
  for (const url of declared.slice(0, 3)) {
    const who = whoIsIn(fileOf(url), o.subjects, others);
    if (who.verdict === "other") {
      console.log(`  [cover] refused the source's photo: its file names ${who.name}, the headline is about ${o.subjects.join(" / ") || "someone else"} (${fileOf(url)})`);
      refused = true;
      continue;
    }
    if (o.strict && who.verdict !== "subject") continue;
    const file = await fetchBiggest(url, `${o.slug}-photo${++n}`);
    if (file) return { file, shows: who.name, why: who.name ? `the source's own photo for this story, file names ${who.name}` : "the source's own photo for this story" };
  }
  // Inside the article: only a photo that says it is the subject.
  // A flyer or artwork (text on text under our headline) only when there is no plain photo of the subject.
  const flyer = (u: string) => Number(/flyer|poster|cartaz|line-?up|artwork|\d{3,4}x\d{3,4}/i.test(fileOf(u).replace(/-\d{2,4}x\d{2,4}(?=\.\w+$)/, "")));
  const inside = (o.images ?? []).filter((i) => !i.linked).sort((a, b) => flyer(a.url) - flyer(b.url));
  for (const img of inside) {
    const who = whoIsIn(`${fileOf(img.url)} ${img.alt}`, o.subjects, others);
    if (who.verdict !== "subject") continue;
    const file = await fetchBiggest(img.url, `${o.slug}-photo${++n}`);
    if (file) return { file, shows: who.name, why: `a photo in the article captioned or named ${who.name}` };
  }
  if (o.strict || refused) return;
  // The page declares no image of its own: the article's lead photo, as long as it doesn't name someone else.
  if (!declared.length) {
    const lead = [...inside].sort((a, b) => a.pos - b.pos).find((i) => i.pos <= 0.35 && whoIsIn(`${fileOf(i.url)} ${i.alt}`, o.subjects, others).verdict !== "other");
    const file = lead ? await fetchBiggest(lead.url, `${o.slug}-photo${++n}`) : undefined;
    if (file) return { file, why: "the article's lead photo" };
  }
  return;
}

/* ---------- More photos of the same story (a reel's collage) ---------- */
// Same rule as the cover, at its strictest, because here nobody reads a caption: a photo gets in only when
// the source declares it as this article's own image, when its file name or caption names the headline's
// subject, or when it is that subject's own Wikipedia photo. A photo that merely sits on the page (another
// act of the line-up, a related story) stays out. Copies of a photo we already have are dropped.
async function lookOf(file: string): Promise<bigint | undefined> {
  try {
    const px = await sharp(file).greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
    let h = 0n;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) h = (h << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
    return h;
  } catch {
    return;
  }
}
const apart = (a: bigint, b: bigint) => { let x = a ^ b, n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; };

export async function storyExtras(o: { slug: string; sourceUrl?: string; subjects: string[]; main?: string; max?: number }): Promise<string[]> {
  const max = o.max ?? 2;
  const seen: bigint[] = [];
  const first = o.main ? await lookOf(o.main) : undefined;
  if (first !== undefined) seen.push(first);
  const out: string[] = [];
  const take = async (file: string | undefined, why: string) => {
    if (!file || out.length >= max) return;
    const { width = 0, height = 0 } = imageSize(fs.readFileSync(file));
    if (width < 600 || height < 400) return;
    const look = await lookOf(file);
    if (look === undefined || seen.some((s) => apart(s, look) <= 10)) return;
    seen.push(look);
    out.push(file);
    console.log(`  [reel] one more photo of the story: ${why}`);
  };
  let n = 0;
  try {
    if (o.sourceUrl && /^https?:\/\//.test(o.sourceUrl)) {
      const a = await fetchArticle(o.sourceUrl);
      // Only the first one that loads: the others a page declares (og:image, twitter:image) are the same
      // photo again, cut for a social card and often with the outlet's logo on it.
      for (const url of (a.declared ?? []).slice(0, 3)) {
        const file = await fetchBiggest(url, `${o.slug}-extra${++n}`);
        if (!file) continue;
        await take(file, "the source's own image for this article");
        break;
      }
      for (const img of (a.images ?? []).filter((i) => !i.linked)) {
        if (out.length >= max) break;
        const who = whoIsIn(`${fileOf(img.url)} ${img.alt}`, o.subjects, []);
        if (who.verdict === "subject") await take(await fetchBiggest(img.url, `${o.slug}-extra${++n}`), `captioned or named ${who.name}`);
      }
    }
    for (const who of o.subjects.slice(0, 2)) {
      if (out.length >= max) break;
      await take((await wikiPhoto(who, "en", `${o.slug}-extra${++n}`, true))?.file, `${who}'s own Wikipedia photo`);
    }
  } catch (e) {
    console.warn(`  [reel] no extra photos: ${(e as Error).message.slice(0, 120)}`);
  }
  return out;
}
