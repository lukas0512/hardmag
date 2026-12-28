// Who is this on Instagram? A name becomes a tag only when we can prove whose account it is. Proof, from
// strongest to weakest:
//   hand       we opened the profile ourselves (state/handles.json)
//   shotgun    the artist links it from their own Shotgun page
//   site       the official website links it
//   wikidata / musicbrainz   the open databases list it for this person (homonyms are thrown out)
//   page       a page about them (a label roster, a festival, a profile) links it: our code opens the page
//              and looks for both the link and the name. What a model remembers or claims proves nothing.
// Confirmed = their own page says so, or their site does and the username is the name; or two sources agree; or one does and the username is the name.
// A one-word name always needs two sources or their own page. Two sources that disagree leave the name untagged. Everything we learn, with the proof, stays in
// state/identities.json. A wrong tag calls a stranger to a story about somebody else: no tag is better.
//   node src/identity.ts "Ben Klock" "Fatboy Slim" [--web] [--fresh]    look names up
//   node src/identity.ts --pending [--limit N] [--web]                  work through state/handles-pending.json
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ROOT } from "./config.ts";
import { cleanHandle, handleFits, nameKey } from "./names.ts";
import { askClaudeJson } from "./write.ts";

export type Proof = { source: "hand" | "shotgun" | "site" | "wikidata" | "musicbrainz" | "page"; handle: string; url?: string };
export type Identity = { name: string; handle: string; proof: Proof[]; at: string; web?: boolean; note?: string }; // handle "": not confirmed (yet)
type Store = { _note?: string; people: Record<string, Identity>; refused: Record<string, string> };

const HAND = path.join(ROOT, "state", "handles.json");
const FILE = path.join(ROOT, "state", "identities.json");
const PENDING = path.join(ROOT, "state", "handles-pending.json");
const RETRY_DAYS = 21;
const UA = "music-news-tagger/1.0";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------- what we know ---------- */

const read = <T>(f: string, d: T): T => {
  if (!fs.existsSync(f)) return d;
  try {
    return JSON.parse(fs.readFileSync(f, "utf8")) as T;
  } catch {
    // Two machines commit this file: a bad merge must not stop a post. Whoever is missing is simply looked up again.
    console.warn(`  [identity] ${path.basename(f)} is not readable: starting over`);
    return d;
  }
};
export function loadIdentities(): Store {
  const s = { people: {}, refused: {}, ...read<Partial<Store>>(FILE, {}) } as Store;
  delete s.people[""]; // the stop line
  return s;
}
function save(s: Store) {
  const sorted = Object.fromEntries(Object.entries(s.people).sort(([a], [b]) => a.localeCompare(b)));
  // One person per line, each ending in a comma: GitHub and the VPS both add names, and git then joins the two
  // versions by itself (merge=union in .gitattributes) into a file that is still valid. The last line is a stop.
  const lines = [`"_note": ${JSON.stringify("Instagram accounts found and proven by src/identity.ts (the proof is next to each). handle \"\" = not confirmed, so never tagged. To correct one, put the right account in handles.json: it always wins.")},`, `"refused": ${JSON.stringify(s.refused)},`, `"people": {`, ...Object.entries(sorted).map(([k, p]) => `${JSON.stringify(k)}: ${JSON.stringify(p)},`), `"": null`, "}"];
  // Written aside, then swapped in: another run reading at that moment never sees half a file.
  fs.writeFileSync(`${FILE}.${process.pid}`, `{\n${lines.join("\n")}\n}\n`);
  fs.renameSync(`${FILE}.${process.pid}`, FILE);
}
const hand = () => {
  const m = new Map<string, { name: string; handle: string }>();
  for (const [name, handle] of Object.entries(read<{ handles?: Record<string, string> }>(HAND, {}).handles ?? {})) if (!m.has(nameKey(name))) m.set(nameKey(name), { name, handle });
  return m;
};

/** Everybody we can tag: key -> name as they write it, and account. Ours by hand first, then the proven ones. */
export function known(): Map<string, { name: string; handle: string }> {
  const m = hand();
  const s = loadIdentities();
  for (const [k, p] of Object.entries(s.people)) if (!m.has(k) && p.handle && !s.refused[p.handle]) m.set(k, { name: p.name, handle: p.handle });
  return m;
}
/** The correct spelling of a name, tagged or not. */
export function spelling(name: string): string {
  const k = nameKey(name);
  const s = loadIdentities(), p = s.people[k];
  return hand().get(k)?.name ?? (p && !s.refused[p.handle] ? p.name : name);
}

/** Their own Shotgun page links this account (formats.ts reads the page). */
export function learnFromShotgun(name: string, handle: string, url: string) {
  const h = cleanHandle(handle), k = nameKey(name);
  if (!h || k.length < 2) return;
  const s = loadIdentities();
  const old = s.people[k];
  if (old?.proof.some((p) => p.source === "shotgun" && p.handle === h)) return;
  const proof = [...(old?.proof ?? []).filter((p) => p.source !== "shotgun"), { source: "shotgun" as const, handle: h, url }];
  s.people[k] = { name: old?.name ?? name, ...judge(name, proof), proof, at: new Date().toISOString() };
  save(s);
}

/** Instagram would not let us tag these (gone, renamed, private). Accounts checked by hand are kept. Returns the ones dropped for good. */
export function markRefused(handles: string[]): string[] {
  const mine = new Set([...hand().values()].map((x) => x.handle.toLowerCase()));
  const s = loadIdentities();
  const gone = handles.map((h) => h.toLowerCase()).filter((h) => !mine.has(h));
  for (const h of gone) s.refused[h] = new Date().toISOString();
  if (gone.length) save(s);
  return gone;
}

/* ---------- the verdict ---------- */

export function judge(name: string, proof: Proof[]): { handle: string; note?: string } {
  const by = new Map<string, Set<string>>();
  for (const p of proof) {
    const id = p.source === "page" ? `page:${hostOf(p.url)}` : p.source;
    by.set(p.handle, (by.get(p.handle) ?? new Set()).add(id));
  }
  if (!by.size) return { handle: "", note: "no account found" };
  // For a name many acts share, the question is which act it is: the website a database led us to only repeats
  // that database's choice ("doof" the label is not Hannah Laing's doof), so it is no second opinion.
  if (plainName(name)) for (const s of by.values()) if (s.size > 1) s.delete("site");
  // A website alone is not enough when the username is not the name: old domains get taken over by others.
  const own = (s: Set<string>, h: string) => s.has("hand") || s.has("shotgun") || (s.has("site") && (s.size >= 2 || (!plainName(name) && handleFits(h, name))));
  const ranked = [...by].sort((a, b) => Number(own(b[1], b[0])) - Number(own(a[1], a[0])) || b[1].size - a[1].size);
  const [handle, from] = ranked[0];
  const rival = ranked[1];
  if (rival && own(rival[1], rival[0]) === own(from, handle) && rival[1].size >= from.size) return { handle: "", note: `sources disagree: ${ranked.map(([h, s]) => `@${h} (${[...s].join(", ")})`).join(" / ")}` };
  if (own(from, handle) || from.size >= 2 || (!plainName(name) && handleFits(handle, name) && !rival)) return { handle };
  if (plainName(name)) return { handle: "", note: `only ${[...from].join(", ")} says @${handle}, and "${name}" is a name many acts share` };
  return { handle: "", note: `only ${[...from].join(", ")} says @${handle}, and the username is not the name` };
}

/* ---------- the sources ---------- */

const hostOf = (u = "") => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
async function getText(url: string, accept = "text/html"): Promise<string> {
  const u = new URL(url);
  // Pages come from databases and web searches: public websites only, never this machine or its network.
  if (!/^https?:$/.test(u.protocol) || !/\.[a-z]{2,}$/i.test(u.hostname) || /(^|\.)(local|internal|localhost)$/i.test(u.hostname)) return "";
  const r = await fetch(u, { headers: { "User-Agent": UA, Accept: accept }, signal: AbortSignal.timeout(15000) });
  if (r.ok) return (await r.text()).slice(0, 3_000_000);
  await r.body?.cancel().catch(() => {}); // an answer nobody reads keeps the whole script from ending
  return "";
}
async function getJson(url: string): Promise<any> {
  // MusicBrainz asks for one request a second and says "busy" now and then.
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(20000) }).catch(() => undefined);
    if (r?.ok) return r.json();
    await r?.body?.cancel().catch(() => {});
    if (r && ![429, 503].includes(r.status)) return undefined;
    await sleep(1500 * (i + 1));
  }
  throw new Error("busy");
}
const instagramIn = (html: string) => [...new Set([...html.replace(/\\\//g, "/").matchAll(/instagram\.com\/([A-Za-z0-9._]+)/gi)].map((m) => cleanHandle(m[1])).filter(Boolean))];

const MUSIC = /\b(djs?|disc jockey|musicians?|producers?|record label|label|night ?clubs?|clubs?|music|festival|band|duo|electronic|techno|house|singer|rapper|composer|remixer|radio|record company|streaming|synthesi[sz]er|audio|venue|magazine|nightlife)\b/i;

// Whole words only: a "warehouse robotics" company is not house music.
const SCENE = /\b(electronica?|[a-z]*[ -]?techno|(deep|tech|acid|afro|electro)?[ -]?house|dance|djs?|disc jockeys?|(night)?clubs?|disco|bass|rave|(psy)?trance|ambient|electro|idm|uk garage|garage house|jungle|drum and bass|dubstep|batida|kuduro|(record|music) producers?)\b/i;
// One word (Johan, Cruz, Station, RIOT) is the name of many acts. For those, a database only counts when
// it says itself that this one is from our scene, and it takes two sources (judge), not one.
const plainName = (name: string) => /^\p{L}+$/u.test(name.trim());

async function wikidata(name: string): Promise<{ name?: string; proof: Proof[]; sites: string[] }> {
  const none = { proof: [], sites: [] };
  const found = await getJson(`https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&uselang=en&type=item&limit=8&search=${encodeURIComponent(name)}`);
  const ids = (found?.search ?? []).map((x: { id: string }) => x.id);
  if (!ids.length) return none;
  const ents = Object.values(((await getJson(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels|aliases|descriptions|claims&languages=en|pt|de|fr|es|mul&ids=${ids.join("|")}`))?.entities ?? {}) as Record<string, any>);
  const k = nameKey(name);
  const same = ents.filter((e) => {
    const names = [...Object.values(e.labels ?? {}), ...Object.values(e.aliases ?? {}).flat()].map((x: any) => nameKey(x.value));
    return names.includes(k) && Object.values(e.descriptions ?? {}).some((d: any) => (plainName(name) ? SCENE : MUSIC).test(d.value)) && !/\b(album|single|song|film|episode|EP)\b/i.test(e.descriptions?.en?.value ?? "");
  });
  if (same.length !== 1) return none; // nobody, or two people of the same name: this source can't tell
  const claim = (p: string): string[] => {
    const cs = (same[0].claims?.[p] ?? []).filter((c: any) => c.rank !== "deprecated" && !c.qualifiers?.P582 && c.mainsnak?.datavalue);
    const best = cs.filter((c: any) => c.rank === "preferred");
    return (best.length ? best : cs).map((c: any) => String(c.mainsnak.datavalue.value));
  };
  const url = `https://www.wikidata.org/wiki/${same[0].id}`;
  const label = [same[0].labels?.en, same[0].labels?.mul, ...Object.values(same[0].labels ?? {})].map((x: any) => x?.value).find((x) => x && nameKey(x) === k);
  return { name: label, proof: claim("P2003").map(cleanHandle).filter(Boolean).map((handle) => ({ source: "wikidata" as const, handle, url })), sites: claim("P856") };
}

// One request a second to MusicBrainz, however many names are being looked up side by side.
let mbQueue: Promise<unknown> = Promise.resolve();
function mb(p: string): Promise<any> {
  const turn = mbQueue.then(() => sleep(1100));
  mbQueue = turn;
  return turn.then(() => getJson(`https://musicbrainz.org/ws/2/${p}${p.includes("?") ? "&" : "?"}fmt=json`));
}
/** Runs `fn` over `xs`, `n` at a time. */
async function pool<T>(xs: T[], n: number, fn: (x: T) => Promise<void>) {
  const left = [...xs];
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (left.length) await fn(left.shift()!); }));
}
async function musicbrainz(name: string): Promise<{ name?: string; proof: Proof[]; sites: string[] }> {
  const k = nameKey(name), q = encodeURIComponent(`"${name.replace(/["\\]/g, " ")}"`);
  for (const type of ["artist", "label"] as const) {
    const list: any[] = (await mb(`${type}?query=${q}&limit=10`))?.[`${type}s`] ?? [];
    const exact = list.filter((a) => [a.name, a["sort-name"], ...(a.aliases ?? []).map((x: any) => x.name)].some((x) => x && nameKey(x) === k));
    const scene = exact.filter((a) => SCENE.test(`${a.disambiguation ?? ""} ${(a.tags ?? []).map((t: any) => t.name).join(" ")}`));
    // Several people share the name: only the one MusicBrainz places in our scene, and only if there is one.
    const one = exact.length === 1 && !plainName(name) ? exact[0] : scene.length === 1 ? scene[0] : undefined;
    if (!one) { if (exact.length) return { proof: [], sites: [] }; continue; }
    const rels: any[] = (await mb(`${type}/${one.id}?inc=url-rels`))?.relations ?? [];
    const live = rels.filter((r) => !r.ended).map((r) => ({ type: r.type as string, url: r.url?.resource as string })).filter((r) => r.url);
    const url = `https://musicbrainz.org/${type}/${one.id}`;
    return {
      name: nameKey(one.name) === k ? one.name : undefined,
      proof: [...new Set(live.filter((r) => /instagram\.com/i.test(r.url)).flatMap((r) => instagramIn(r.url)))].map((handle) => ({ source: "musicbrainz" as const, handle, url })),
      sites: live.filter((r) => r.type === "official homepage" || r.type === "official site").map((r) => r.url),
    };
  }
  return { proof: [], sites: [] };
}

/** The official website's own Instagram link. A site that links several accounts only counts for the one that reads like the name. */
async function ownSite(name: string, sites: string[]): Promise<Proof[]> {
  for (const url of [...new Set(sites)].slice(0, 2)) {
    const hs = instagramIn(await getText(url).catch(() => ""));
    const mine = hs.length === 1 ? hs : hs.filter((h) => handleFits(h, name)).slice(0, 1);
    if (mine.length) return [{ source: "site", handle: mine[0], url }];
  }
  return [];
}

const WebSchema = z.object({
  people: z.array(z.object({
    name: z.string().describe("the name exactly as given in the list"),
    spelling: z.string().describe("the name as they write it themselves (capitals, accents, symbols)"),
    handle: z.string().describe("their official Instagram username without @, or an empty string if you did not find it"),
    pages: z.array(z.string()).describe("up to 5 full URLs of pages you opened or found that LINK to that Instagram account and are about them: their own website, linktree, label roster, booking agency, festival or club page, Bandcamp, Beatport, Resident Advisor. Never instagram.com or facebook.com itself"),
  })),
});
async function web(names: string[], context: string): Promise<Map<string, { name: string; proof: Proof[] }>> {
  const out = new Map<string, { name: string; proof: Proof[] }>();
  const r = await askClaudeJson(WebSchema, `Find the official Instagram account of each of these names from electronic music (DJs, producers, labels, clubs, festivals, promoters). We tag them in a news post, so a homonym or a fan page is a serious mistake: check that the account belongs to the one in our story.

${context ? `Our story: ${context}\n\n` : ""}Names:\n${names.map((n) => `- ${n}`).join("\n")}

For each: search the web, open the pages, and give the username together with pages that link to it. We open every page ourselves and look for the link, so list only pages that really carry it. If you can't find it, or can't tell which of several people it is, leave the handle empty.`, true).catch((e) => (console.warn(`  [identity] web search failed: ${(e as Error).message.slice(0, 120)}`), null));
  for (const p of r?.people ?? []) {
    const asked = names.find((n) => nameKey(n) === nameKey(p.name)), handle = cleanHandle(p.handle);
    if (!asked) continue;
    const proof: Proof[] = [];
    for (const url of handle ? p.pages.slice(0, 5) : []) {
      const host = hostOf(url);
      if (!host || /(^|\.)(instagram|facebook|threads|google|bing|duckduckgo)\./i.test(host)) continue;
      const html = await getText(url).catch(() => "");
      const links = instagramIn(html);
      if (!links.includes(handle) || !nameKey(html.replace(/<[^>]+>/g, " ")).includes(nameKey(asked))) continue;
      const own = nameKey(asked).length >= 4 && host.replace(/[^a-z0-9]/g, "").includes(nameKey(asked).replace(/[^a-z0-9]/g, "") || "?");
      proof.push({ source: own && links.length <= 3 && !plainName(asked) ? "site" : "page", handle, url });
    }
    out.set(nameKey(asked), { name: nameKey(p.spelling) === nameKey(asked) ? p.spelling.trim() : asked, proof });
  }
  return out;
}

/* ---------- looking people up ---------- */

/** Looks up everybody we don't know yet and remembers the answer. context: the story, to tell homonyms apart.
 *  minutes: past that no new search starts, so a long lineup never holds a post back (the rest waits for next time). */
export async function identify(names: string[], context = "", o: { web?: boolean; fresh?: boolean; minutes?: number } = {}): Promise<void> {
  const end = Date.now() + (o.minutes ?? 8) * 6e4;
  const byHand = hand();
  const todo = [...new Map(names.map((n) => n.trim()).filter((n) => nameKey(n).length >= 2 && !byHand.has(nameKey(n))).map((n) => [nameKey(n), n])).entries()].filter(([k]) => {
    const p = loadIdentities().people[k];
    return o.fresh || !p || (!p.handle && ((o.web !== false && !p.web) || Date.now() - Date.parse(p.at) > RETRY_DAYS * 864e5));
  });
  const open: string[] = [];
  await pool(todo, 5, async ([k, name]) => {
    if (Date.now() > end) return;
    const none = { name: undefined, proof: [], sites: [] } as Awaited<ReturnType<typeof wikidata>>;
    let missed = false; // a database did not answer: "not found" would be a lie, so we ask again next time
    const wd = await wikidata(name).catch(() => (missed = true, none));
    let site = await ownSite(name, wd.sites);
    // MusicBrainz takes one question a second: it is only asked when Wikidata and their own site don't settle it.
    const mbz = judge(name, [...wd.proof, ...site]).handle && site.length ? none : await musicbrainz(name).catch(() => (missed = true, none));
    if (!site.length) site = await ownSite(name, mbz.sites);
    const s = loadIdentities();
    const proof = [...(s.people[k]?.proof ?? []).filter((p) => p.source === "shotgun" || p.source === "page"), ...wd.proof, ...mbz.proof, ...site];
    const v = judge(name, proof);
    s.people[k] = { name: mbz.name ?? wd.name ?? s.people[k]?.name ?? name, ...v, proof, at: new Date(missed && !v.handle ? 0 : Date.now()).toISOString() };
    save(s);
    if (!v.handle) open.push(name);
  });
  const parts = Array.from({ length: Math.ceil(open.length / 6) }, (_, i) => open.slice(i * 6, i * 6 + 6));
  if (o.web !== false) await pool(parts, 3, async (part) => {
    if (Date.now() > end) return;
    const found = await web(part, context);
    if (!found.size) return; // the search itself failed: it is asked again next time
    const s = loadIdentities();
    for (const name of part) {
      const k = nameKey(name), f = found.get(k), p = s.people[k] ?? { name, handle: "", proof: [], at: "" };
      const proof = [...p.proof, ...(f?.proof ?? []).filter((x) => !p.proof.some((y) => y.url === x.url && y.handle === x.handle))];
      s.people[k] = { name: p.name !== name ? p.name : (f?.name ?? name), ...judge(name, proof), proof, at: new Date().toISOString(), web: true };
    }
    save(s);
  });
  // Nobody waits in the pending list once looked up and confirmed.
  const k = known();
  const pending = read<{ name: string }[]>(PENDING, []);
  const left = pending.filter((p) => !k.has(nameKey(p.name)));
  if (left.length !== pending.length) fs.writeFileSync(PENDING, JSON.stringify(left, null, 2) + "\n");
  const s = loadIdentities();
  for (const [key, name] of todo) {
    const p = s.people[key];
    if (!p) continue;
    console.log(p.handle ? `  ✓ ${p.name}: @${p.handle} (${p.proof.filter((x) => x.handle === p.handle).map((x) => (x.source === "page" ? hostOf(x.url) : x.source)).join(", ")})` : `  · ${p.name}: ${p.note ?? "not found"}`);
  }
}

if (process.argv[1]?.endsWith("identity.ts")) {
  const args = process.argv.slice(2);
  const limit = args.includes("--limit") ? Number(args[args.indexOf("--limit") + 1]) : 999;
  const names = args.includes("--pending") ? read<{ name: string }[]>(PENDING, []).map((p) => p.name).slice(-limit) : args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--limit");
  await identify(names, "", { web: args.includes("--web"), fresh: args.includes("--fresh"), minutes: 120 });
  const s = loadIdentities();
  const mine = names.map((n) => s.people[nameKey(n)]).filter(Boolean);
  console.log(`${mine.filter((p) => p.handle).length}/${names.length} confirmed`);
}
