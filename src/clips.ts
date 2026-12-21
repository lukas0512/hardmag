// Film for the reels. Moving pictures of the story's subject, and only footage we may use:
//   1. our own library, state/clips.json: clips an artist, a club, a promoter or a photographer gave us
//      (field "permission": who said yes, where and when), or that we filmed ourselves;
//      "start" is the second where the part we want begins: a promoter's film shows many people, and only
//      who chose the clip knows where the story's subject is on screen;
//   2. only when REEL_COMMONS=1: the subject's own category on Wikimedia Commons, when it holds a freely
//      licensed film. Off by default, for two reasons found in December 2026: about one artist in forty has
//      one, and the one we tried (a club night's film) also shows three other DJs with their names on screen.
//      A machine cannot tell which seconds show whom, so such a film goes into the library by hand instead.
// Never a clip taken from YouTube, Instagram or TikTok without permission, never stock footage, and never
// film of somebody else: the rule is the cover's rule (cover.ts). A clip is always shown with its label
// and credit on screen, its sound is never used, and the credit goes in the caption.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { PATHS, ROOT } from "./config.ts";
import { nameKeys } from "./cover.ts";
import type { ReelFilm } from "./templates.ts";

export type Footage = { file: string; shows: string; label: string; credit: string; why: string; start?: number };
// file: a clip in clips/ (path from the repo's root), or url: where it can be fetched. names: who or what it
// shows, as our headlines write them. start: second where the part to use begins (default: the liveliest part).
type LibClip = { file?: string; url?: string; names: string[]; credit: string; label?: string; start?: number; permission: string };

const LIB = path.join(ROOT, "state", "clips.json");
const UA = { "User-Agent": "HARDMAG-bot/1.0 (music news; hardmag.pt)" };
const FREE = /^(cc[ -]?by|cc[ -]?by[ -]?sa|cc0|public domain|pd)/i;
const SCENE = /\b(dj|disc jockey|music|musician|producer|band|duo|trio|group|singer|rapper|composer|record label|nightclub|club|festival|venue|concert|rave|parade|músic|produtor|banda|discoteca|editora|festa)/i;
const norm = (s = "") => s.replace(/[øØ]/g, "o").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const strip = (s = "") => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dir = () => { const d = path.join(PATHS.tmp, "clips"); fs.mkdirSync(d, { recursive: true }); return d; };

async function download(url: string): Promise<string | undefined> {
  const file = path.join(dir(), `${crypto.createHash("sha1").update(url).digest("hex").slice(0, 16)}${path.extname(new URL(url).pathname).slice(0, 6) || ".mp4"}`);
  if (fs.existsSync(file) && fs.statSync(file).size > 10000) return file;
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(180000) });
  if (!res.ok) return;
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

async function fromLibrary(subjects: string[]): Promise<Footage | undefined> {
  if (!fs.existsSync(LIB)) return;
  const clips: LibClip[] = JSON.parse(fs.readFileSync(LIB, "utf8")).clips ?? [];
  for (const who of subjects) {
    const c = clips.find((c) => c.permission?.trim() && c.credit?.trim() && c.names?.some((n) => norm(n) === norm(who)));
    if (!c) continue;
    const file = c.file ? path.join(ROOT, c.file) : c.url ? await download(c.url).catch(() => undefined) : undefined;
    if (file && fs.existsSync(file)) return { file, shows: who, start: c.start, label: c.label?.trim() || "Footage", credit: `Film: ${c.credit}`, why: `our library (${c.permission})` };
  }
}

const api = async (host: string, q: string): Promise<any> => {
  await sleep(1200); // Wikimedia turns away clients that ask too fast
  const r = await fetch(`https://${host}/w/api.php?format=json&${q}`, { headers: UA, signal: AbortSignal.timeout(20000) });
  return r.json();
};

// The subject's own Commons category, found through their Wikipedia article (which must be about music or
// nightlife and carry exactly this name: "Branko" or "Station" lead to other people and things).
async function fromCommons(who: string): Promise<Footage | undefined> {
  const w = await api("en.wikipedia.org", `action=query&prop=pageprops|description&redirects=1&titles=${encodeURIComponent(who)}`);
  const page = Object.values(w?.query?.pages ?? {})[0] as any;
  const bare = (t = "") => norm(t.replace(/\s*\(.*\)$/, ""));
  if (!page?.pageprops?.wikibase_item || bare(page.title) !== bare(who) || page.pageprops.disambiguation !== undefined || !SCENE.test(page.description ?? "")) return;
  const d = await api("www.wikidata.org", `action=wbgetclaims&entity=${page.pageprops.wikibase_item}&property=P373`);
  const cat: string | undefined = d?.claims?.P373?.[0]?.mainsnak?.datavalue?.value;
  if (!cat) return;
  const m = await api("commons.wikimedia.org", `action=query&list=categorymembers&cmtype=file&cmlimit=200&cmtitle=${encodeURIComponent("Category:" + cat)}`);
  const films: string[] = (m?.query?.categorymembers ?? []).map((x: any) => x.title).filter((t: string) => /\.(webm|ogv|mp4|mov)$/i.test(t));
  for (const title of films.slice(0, 4)) {
    const v = await api("commons.wikimedia.org", `action=query&prop=videoinfo&viprop=url|size|extmetadata|derivatives&titles=${encodeURIComponent(title)}`);
    const vi = (Object.values(v?.query?.pages ?? {})[0] as any)?.videoinfo?.[0];
    const lic = strip(vi?.extmetadata?.LicenseShortName?.value);
    if (!vi || !FREE.test(lic) || (vi.duration ?? 0) < 5 || Math.min(vi.width ?? 0, vi.height ?? 0) < 480) continue;
    // The original when it is a sensible size, otherwise the largest copy Commons made of it.
    const copies = ((vi.derivatives ?? []) as any[]).filter((x) => /webm/.test(x.type ?? "") && x.height >= 480).sort((a, b) => b.height - a.height);
    const url: string = vi.size <= 80e6 ? vi.url : copies[0]?.src;
    const file = url ? await download(url).catch(() => undefined) : undefined;
    if (!file) continue;
    const year = strip(vi.extmetadata?.DateTimeOriginal?.value).match(/(19|20)\d\d/)?.[0];
    return { file, shows: who, label: year ? `Archive · ${year}` : "Archive", credit: `Film: ${strip(vi.extmetadata?.Artist?.value).slice(0, 60) || "Unknown"}, ${lic}, via Wikimedia Commons`, why: `${who}'s own category on Wikimedia Commons (${title.replace(/^File:/, "")})` };
  }
}

/** Film of one of the story's subjects (the names its headline is about, first one first), or nothing. */
export async function findFootage(subjects: string[], commons = true): Promise<Footage | undefined> {
  if (/^(0|off|no)$/i.test(process.env.REEL_CLIPS ?? "")) return;
  const names = subjects.filter((n) => nameKeys(n).length).slice(0, 2);
  try {
    const own = await fromLibrary(names);
    if (own) return own;
    if (commons && /^(1|on|yes)$/i.test(process.env.REEL_COMMONS ?? "")) for (const who of names) { const f = await fromCommons(who); if (f) return f; }
  } catch (e) {
    console.warn(`  [reel] no film: ${(e as Error).message.slice(0, 140)}`);
  }
}

/* ---------- Cutting a clip for a scene ---------- */
const probe = (file: string) => {
  const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation:format=duration", "-of", "json", file], { encoding: "utf8" });
  try {
    const j = JSON.parse(r.stdout), s = j.streams[0], turned = Math.abs(Number(s.side_data_list?.[0]?.rotation ?? 0)) % 180 === 90;
    return { w: turned ? s.height : s.width, h: turned ? s.width : s.height, secs: Number(j.format.duration) || 0 };
  } catch {
    return { w: 0, h: 0, secs: 0 };
  }
};

// Where the clip is worth watching: the stretch with the most going on that is neither black nor a
// flicker of cuts. Looks at the film four times a second, as tiny grey pictures.
function liveliest(file: string, total: number, want: number, taken: [number, number][]): number {
  const W = 48, H = 27, FPS = 4, span = Math.min(total, 600);
  const r = spawnSync("ffmpeg", ["-v", "error", "-t", String(span), "-i", file, "-vf", `fps=${FPS},scale=${W}:${H},format=gray`, "-f", "rawvideo", "-"], { maxBuffer: 1 << 28 });
  const px = r.stdout as Buffer, n = Math.floor((px?.length ?? 0) / (W * H));
  if (n < FPS * 2) return Math.max(0, (total - want) / 2);
  const luma: number[] = [], move: number[] = [];
  for (let f = 0; f < n; f++) {
    let sum = 0, diff = 0;
    for (let i = 0; i < W * H; i++) { const v = px[f * W * H + i]; sum += v; if (f) diff += Math.abs(v - px[(f - 1) * W * H + i]); }
    luma.push(sum / (W * H)); move.push(diff / (W * H));
  }
  const len = Math.max(1, Math.round(want * FPS)), from = Math.round(Math.min(span * 0.06, 6) * FPS), to = Math.max(from, n - len - Math.round(Math.min(span * 0.1, 8) * FPS));
  let best = from, top = -Infinity;
  for (let a = from; a <= to; a++) {
    if (taken.some(([s, e]) => a / FPS < e + 1 && a / FPS + want > s - 1)) continue;
    let score = 0, dark = 0, cuts = 0;
    for (let f = a; f < a + len && f < n; f++) { score += Math.min(move[f], 14); if (luma[f] < 22) dark++; if (move[f] > 30) cuts++; }
    score = score / len - 30 * (dark / len) - 2.5 * Math.max(0, cuts - Math.ceil(want / 1.5)) + Math.min(6, luma[a + (len >> 1)] / 20);
    if (score > top) { top = score; best = a; }
  }
  return best / FPS;
}

/** `secs` of the clip as frames at 30 a second, cut to the reel's width. taken: stretches already used. */
export function cutFilm(src: Footage, secs: number, name: string, taken: [number, number][] = []): (ReelFilm & { from: number }) | undefined {
  const p = probe(src.file);
  if (!p.w || p.secs < 2) return;
  const want = Math.min(secs, Math.max(2, p.secs - 0.5));
  // The chosen second for the first scene; a second scene carries on from where the first one stopped.
  const from = src.start !== undefined ? Math.min(Math.max(0, p.secs - want), taken.length ? taken[taken.length - 1][1] : src.start) : liveliest(src.file, p.secs, want, taken);
  // A wide film keeps its whole width, as a band across the frame; an upright one fills the picture's room.
  const ar = p.w / p.h, width = 1080, height = ar >= 1.2 ? Math.min(720, Math.max(540, Math.round(1080 / ar / 2) * 2)) : ar >= 0.8 ? 760 : 900;
  const out = path.join(dir(), `${name}-frames`);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  // A clip shorter than its scene runs a little slower instead of freezing on its last frame.
  const slow = Math.min(1.5, secs / want);
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-ss", from.toFixed(2), "-t", want.toFixed(2), "-i", src.file, "-an",
    "-vf", `setpts=${slow.toFixed(3)}*PTS,fps=30,scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},eq=contrast=1.06:saturation=0.94`,
    "-q:v", "3", path.join(out, "%04d.jpg")], { encoding: "utf8" });
  const frames = r.status === 0 ? fs.readdirSync(out).filter((f) => f.endsWith(".jpg")).length : 0;
  if (frames < 30) { fs.rmSync(out, { recursive: true, force: true }); return; }
  taken.push([from, from + want]);
  return { dir: out, frames, width, height, label: src.label, credit: src.credit, from };
}
