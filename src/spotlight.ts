// Picks the next artist for an original Artist Spotlight (the one featured least recently)
// and gathers what our feeds have published about them lately.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./config.ts";
import { fetchArticle, type Story } from "./fetch.ts";
import { loadState } from "./state.ts";
import type { Focus } from "./photo.ts";

// wiki: "en:Title" or "pt:Title". photo: "wiki" (free photo on their Wikipedia page) or a photo we
// were given ({ file in photos/, credit }). Only artists with a photo get a spotlight.
export type Artist = { name: string; handle: string; lane: string; wiki?: string; photo?: "wiki" | { file: string; credit: string }; focus?: Focus };
const FILE = path.join(ROOT, "state", "spotlight.json");
const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

// The same artist comes back after this long at the earliest, counting BOTH formats (spotlight and "Did you
// know?"). They used to keep separate, shorter clocks (10 and 30 days): with six Portuguese artists who have a
// photo, DJ Marfox was in the feed seven times in five weeks and the seventh post got no reaction at all.
const REPEAT_DAYS = Number(process.env.ARTIST_REPEAT_DAYS || 60);
const lastOut = (d: any, a: Artist): string => [d.featured?.[a.handle] ?? "", d.curiosityDone?.[a.handle] ?? ""].sort().pop()!;
const rested = (d: any, a: Artist) => !lastOut(d, a) || Date.now() - Date.parse(lastOut(d, a)) > REPEAT_DAYS * 864e5;

/** Headlines we have already published about this artist: the next piece must tell something else. */
export const alreadyTold = (a: Artist): string[] => loadState().posted.filter((p) => ` ${norm(p.headline ?? "")} `.includes(` ${norm(a.name)} `)).map((p) => p.headline);
// In a news post of the last two weeks: a spotlight now would be the same face again.
const justSeen = (a: Artist) => loadState().posted.some((p) => Date.now() - Date.parse(p.at) < 14 * 864e5 && ` ${norm(p.headline ?? "")} `.includes(` ${norm(a.name)} `));

// lane: only artists whose lane matches (e.g. /portugal/i).
export function nextArtist(lane?: RegExp): Artist | undefined {
  if (!fs.existsSync(FILE)) return;
  const d = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const { tried = {} } = d;
  // Least recently featured (or tried and dropped) first; artists with a Wikipedia page first among equals.
  const last = (a: Artist) => [lastOut(d, a), tried[a.handle] ?? ""].sort().pop()!;
  return [...(d.artists ?? []), ...(d.curiosity ?? [])]
    .map((a) => a as Artist)
    .filter((a) => !lane || lane.test(a.lane))
    .filter((a) => a.photo)
    .filter((a) => rested(d, a) && !justSeen(a))
    // Dropped by the editor in the last day: not again. When this artist was the only one left, every
    // retry of the slot wrote and reviewed the same spotlight from scratch (five times in one run).
    .filter((a) => !tried[a.handle] || Date.now() - Date.parse(tried[a.handle]) > 20 * 36e5)
    .sort((a, b) => last(a).slice(0, 10).localeCompare(last(b).slice(0, 10)) || Number(!a.wiki) - Number(!b.wiki))[0];
}

// The chief editor dropped this artist's spotlight: rotate to the next one on the following attempt.
export function markTried(a: Artist) {
  const d = JSON.parse(fs.readFileSync(FILE, "utf8"));
  d.tried = { ...(d.tried ?? {}), [a.handle]: new Date().toISOString() };
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2) + "\n");
}

export function markFeatured(a: Artist) {
  const d = JSON.parse(fs.readFileSync(FILE, "utf8"));
  d.featured = { ...(d.featured ?? {}), [a.handle]: new Date().toISOString() };
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2) + "\n");
}

export async function gatherMaterial(a: Artist, stories: Story[]): Promise<{ text: string; image?: string; wiki?: { lang: string; title: string } }> {
  const n = norm(a.name);
  const hits = stories.filter((s) => norm(`${s.title} ${s.summary}`).includes(n)).slice(0, 3);
  const parts: string[] = [];
  let image: string | undefined;
  for (const s of hits) {
    const art = await fetchArticle(s.url);
    parts.push(`[${s.source}] ${s.title}\n${(art.text || s.summary).slice(0, 2500)}`);
    image ??= art.ogImage || s.feedImage; // only used when its file name says it is this artist (cover.ts, strict)
  }
  // Background from Wikipedia (public API), so a spotlight has verifiable facts even when no
  // outlet wrote about the artist this week.
  const bio = await wikipedia(a);
  if (bio) parts.push(bio);
  // The Wikipedia page matched the artist, so its lead photo is theirs too (used if no press photo).
  const m = bio.match(/^\[Wikipedia \((\w+)\): (.+)\]/);
  return { text: parts.join("\n\n"), image, wiki: m ? { lang: m[1], title: m[2] } : undefined };
}

async function wikipedia(a: Artist): Promise<string> {
  const [lang, title] = a.wiki?.includes(":") ? [a.wiki.slice(0, 2), a.wiki.slice(3)] : ["en", a.name];
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(title)}`;
  try {
    const r = await fetch(url, { headers: { "User-Agent": "HARDMAG-bot/1.0 (music news)" }, signal: AbortSignal.timeout(20000) });
    const pages = (await r.json())?.query?.pages ?? {};
    const page = Object.values(pages)[0] as { extract?: string; title?: string } | undefined;
    const text = page?.extract?.trim();
    if (!text || text.length < 200 || (!a.wiki && (norm(page!.title ?? "") !== norm(a.name) || !/music|dj|producer|músic|produtor/i.test(text.slice(0, 600))))) return "";
    return `[Wikipedia (${lang}): ${page!.title}]\n${text.replace(/\n{2,}/g, "\n").slice(0, 5000)}`;
  } catch {
    return "";
  }
}

// "Did you know?" format: Portuguese artists with a photo first, then the bigger names in `curiosity`.
export function nextCuriosity(): Artist | undefined {
  const d = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const done: Record<string, string> = d.curiosityDone ?? {};
  const all: Artist[] = [...(d.artists ?? []).filter((a: Artist) => a.photo), ...(d.curiosity ?? [])];
  const ok = all.filter((a) => rested(d, a) && !justSeen(a));
  const pt = ok.filter((a) => /portugal|lisbon|porto/i.test(a.lane));
  const pool = (pt.length && Math.random() < 0.5 ? pt : ok).sort((a, b) => (done[a.handle] ?? "").localeCompare(done[b.handle] ?? ""));
  return pool[0];
}

export function markCuriosity(a: Artist) {
  const d = JSON.parse(fs.readFileSync(FILE, "utf8"));
  d.curiosityDone = { ...(d.curiosityDone ?? {}), [a.handle]: new Date().toISOString() };
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2) + "\n");
}
