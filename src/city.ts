// A city by its numbers: "Lisbon, the next 30 days". Which clubs have the most nights, which DJs are booked
// most, what the city sounds like and what a night costs. Every figure is counted from what is listed on
// Shotgun the day the post is made; nothing here is an opinion, and no one is called "the best".
// Lux Frágil's come from its own site. What it cannot see is said on the post: nights sold elsewhere and
// nights not announced yet.
//   node src/city.ts Lisbon [--days 30] [--from out/tmp/listings.txt]     prints the numbers, publishes nothing
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { scrapeListings, shotgunDetails } from "./formats.ts";
import { askClaudeJson } from "./write.ts";
import { ROOT } from "./config.ts";

export type CityRow = { name: string; n: number; note?: string; handle?: string };
export type CityNumbers = {
  city: string; days: number; from: string; to: string; label: string;
  nights: number; // club nights counted
  venues: number;
  clubs: CityRow[]; // most nights listed
  djs: CityRow[]; // booked on the most nights (two or more)
  sounds: CityRow[]; // nights per main sound
  price: { median?: number; free: number; paid: number; min?: number; max?: number };
  busiest?: { day: string; n: number }; // the date with the most nights
};

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const norm = (x = "") => x.replace(/[øØ]/g, "o").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
const iso = (d: Date) => d.toISOString().slice(0, 10);

type Line = { n: number; head: string; date: string; price?: number; free: boolean; tags: string[]; untagged: boolean; link: string };

// "[Lisbon] Riktus Hard-XXX-Mas Ministerium Dec 26 | 10:00 PM €18.00 HARD TECHNO INDUSTRIAL | https://…"
// The night an event belongs to: one that starts before 06:00 is the night before.
export function parseListing(text: string, city: string, today = new Date()): Line[] {
  const out: Line[] = [];
  for (const raw of text.split("\n")) {
    const m = raw.match(/^\[(\w+)\] (.+?) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})(?:, (\d{4}))? \| (\d{1,2}):(\d{2}) ([AP]M)(.*) \| (https:\S+)$/);
    if (!m || m[1] !== city) continue;
    const mon = MON.indexOf(m[3]);
    let year = m[5] ? +m[5] : today.getUTCFullYear();
    if (!m[5] && mon < today.getUTCMonth() - 1) year++; // "Jan 3" seen in December is next year
    const h = (+m[6] % 12) + (m[8] === "PM" ? 12 : 0);
    const d = new Date(Date.UTC(year, mon, +m[4]) - (h < 6 ? 864e5 : 0));
    const rest = m[9].trim();
    const pm = rest.match(/€\s?(\d+(?:[.,]\d+)?)/);
    const free = /\bfree\b/i.test(rest);
    const tags = rest.replace(/^.*?(€\s?[\d.,]+|\bfree\b)/i, "").replace(/\+\d+\s*$/, "").trim();
    out.push({ n: out.length + 1, head: m[2].trim(), date: iso(d), price: pm ? parseFloat(pm[1].replace(",", ".")) : undefined, free, tags: tags ? tagsOf(tags) : [], untagged: !tags.replace(/sold out|pre-registration/i, "").trim(), link: m[10] });
  }
  return out;
}

// Shotgun's genre tags run together ("HARD TECHNO INDUSTRIAL HARD GROOVE"): read the known ones, longest first.
const TAGS = ["HARD TECHNO", "HARD GROOVE", "HARD HOUSE", "HARD BOUNCE", "MINIMAL TECHNO", "MINIMAL HOUSE", "DUB TECHNO", "MELODIC TECHNO", "ACID TECHNO", "TECH HOUSE", "AFRO HOUSE", "DEEP HOUSE", "PROGRESSIVE HOUSE", "MELODIC HOUSE", "MICRO HOUSE", "ACID HOUSE", "DRUM AND BASS", "DRUM & BASS", "UK GARAGE", "HIP HOP", "INDUSTRIAL", "SCHRANZ", "HARDCORE", "HARDSTYLE", "MINIMAL", "TECHNO", "HOUSE", "DISCO", "BOUNCE", "GROOVE", "TRANCE", "PSYTRANCE", "ELECTRO", "BREAKS", "GARAGE", "DOWNTEMPO", "AMBIENT", "FUNK", "REGGAETON", "POP", "ROCK", "INDIE", "CLASSICAL", "JAZZ", "LATIN", "COMMERCIAL", "EDM"];
function tagsOf(text: string): string[] {
  const out: string[] = [];
  let t = ` ${text.toUpperCase()} `;
  while (t.trim()) {
    const hit = TAGS.find((g) => t.startsWith(` ${g} `));
    if (hit) { out.push(hit); t = t.slice(hit.length + 1); } else t = t.replace(/^ \S+/, "");
  }
  return out;
}
// The night's main sound: its first tag that is one of ours (Shotgun lists the main genre first).
const SOUND: [RegExp, string][] = [
  [/^(HARD TECHNO|INDUSTRIAL|SCHRANZ|HARDCORE|HARDSTYLE)$/, "Hard techno"],
  [/^(HARD GROOVE|GROOVE)$/, "Fast groove"],
  [/^(HARD HOUSE|HARD BOUNCE|BOUNCE)$/, "Bouncy"],
  [/^(MINIMAL TECHNO|MINIMAL HOUSE|MINIMAL|MICRO HOUSE|DUB TECHNO)$/, "Minimal"],
  [/^(TECHNO|MELODIC TECHNO|ACID TECHNO)$/, "Techno"],
  [/^(TECH HOUSE)$/, "Tech house"],
  [/^(AFRO HOUSE)$/, "Afro house"],
  [/^(HOUSE|DEEP HOUSE|PROGRESSIVE HOUSE|MELODIC HOUSE|ACID HOUSE|DISCO)$/, "House & disco"],
];
// A pop or latin night that also plays some house is not a night of this scene.
const OTHER = /^(POP|REGGAETON|LATIN|COMMERCIAL|HIP HOP|ROCK|INDIE|CLASSICAL|EDM)$/;
const OURS = /TECHNO|HOUSE|GROOVE|BOUNCE|MINIMAL|INDUSTRIAL|SCHRANZ|DISCO|ELECTRO|TRANCE/;
const soundOf = (tags: string[]) => { for (const t of tags) for (const [re, s] of SOUND) if (re.test(t)) return s; return ""; };

const KNOWN: Record<string, string> = Object.assign({}, ...(function flat(o: any): any[] { return [Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string")), ...Object.values(o).filter((v) => v && typeof v === "object").flatMap(flat)]; })(JSON.parse(fs.readFileSync(path.join(ROOT, "state", "handles.json"), "utf8"))));
// Venues whose Shotgun name is not how they write it.
const SPELLED: Record<string, string> = { komplexlisbon: "KØMPLEX", komplex: "KØMPLEX" };
// The top of a table without cutting a tie in half: a group that does not fit whole is left out whole.
export function top<T extends { n: number }>(rows: T[], max = 7): T[] {
  if (rows.length <= max) return rows;
  const cut = rows[max].n;
  return rows[max - 1].n > cut ? rows.slice(0, max) : rows.filter((r) => r.n > cut);
}

// Lux Frágil sells its own tickets: its nights are read from the programme on its site. A block is a date, a
// title, then who plays per floor (DISCO, BAR); its early concerts are not club nights.
export function luxNights(text: string): { date: string; artists: string[] }[] {
  const parts = text.split(/(?:SEGUNDA|TERÇA|QUARTA|QUINTA|SEXTA|SÁBADO|DOMINGO)\s+(\d{2})\.(\d{2})\.(\d{4})/);
  const out: { date: string; artists: string[] }[] = [];
  for (let i = 1; i + 3 < parts.length; i += 4) {
    if (/concerto/i.test(parts[i + 3])) continue;
    const names = parts[i + 3].split(/LuxFrágil/)[0].split(" / ").map((x) => x.trim()).filter(Boolean);
    const at = names.findIndex((x) => /^(ticket|DISCO|BAR)$/i.test(x));
    out.push({ date: `${parts[i + 2]}-${parts[i + 1]}-${parts[i]}`, artists: names.slice(at < 0 ? names.length : at).filter((x) => !/^(ticket|DISCO|BAR)$/i.test(x)).flatMap((x) => x.replace(/\s+live$/i, "").split(/\s+B2B\s+/i)).map((x) => (/\s/.test(x) ? x.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : x)) }); // the site writes in capitals
  }
  return out;
}

const Read = z.object({
  rows: z.array(z.object({
    n: z.number(),
    venue: z.string().describe("the venue's name exactly as it is written at the end of the line, '' if the line names none"),
    night: z.boolean().describe("true only for a club night, party or rave with DJs playing electronic music to dance to. false for workshops, yoga, classes, dinners, tours, boat cruises, concerts of bands, festivals' multi-day passes, anything that is not a night out with DJs"),
  })),
});

export async function cityNumbers(city: "Lisbon" | "Porto", o: { days?: number; listings?: string; lux?: string; today?: Date } = {}): Promise<CityNumbers | null> {
  const days = o.days ?? 30, today = o.today ?? new Date();
  const from = iso(today), to = iso(new Date(today.getTime() + (days - 1) * 864e5));
  const got = o.listings === undefined ? await scrapeListings(8, Infinity) : { shotgun: o.listings, lux: o.lux ?? "" };
  const text = got.shotgun;
  const lines = parseListing(text, city, today).filter((l) => l.date >= from && l.date <= to && (l.untagged || l.tags.some((t) => OURS.test(t))) && !l.tags.some((t) => OTHER.test(t)));
  console.log(`city: ${lines.length} ${city} listings with our sounds, ${from} to ${to}`);
  if (lines.length < 12) return null;
  // Claude only reads each line: where the title ends and the venue begins, and whether it is a night out.
  // Its answer is checked: the venue must be written in that line.
  const rows: (Line & { venue: string })[] = [];
  for (let i = 0; i < lines.length; i += 70) {
    const part = lines.slice(i, i + 70);
    const r = await askClaudeJson(Read, `These are event listings from Shotgun for ${city}. Each line is the event's title followed directly by its venue's name. For every line give the venue exactly as written and say whether it is a club night (see the field's description). Answer for every number.\n\n${part.map((l) => `${l.n}. ${l.head} [${l.tags.slice(0, 3).join(", ")}]`).join("\n")}`);
    for (const x of r?.rows ?? []) {
      const l = part.find((p) => p.n === x.n);
      if (!l || !x.night || norm(x.venue).length < 3 || /^(lisbo[an]|porto|portugal|tba|secret(location)?)$/.test(norm(x.venue)) || !norm(l.head).endsWith(norm(x.venue))) continue;
      rows.push({ ...l, venue: SPELLED[norm(x.venue)] ?? x.venue.normalize("NFKC").trim().replace(/(\.{2,}|…)$/, "") });
    }
  }
  // One night per venue and date (a venue's two rooms, or a listing shown twice, count once).
  const seen = new Set<string>();
  const nights = rows.filter((r) => { const k = `${norm(r.venue)}|${r.date}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const lux = city === "Lisbon" ? luxNights(got.lux).filter((x) => x.date >= from && x.date <= to) : [];
  if (city === "Lisbon" && !lux.length) console.warn("city: no Lux Frágil nights read: not counting Lisbon without it");
  if (city === "Lisbon" && !lux.length) return null;
  for (const x of lux) nights.push({ n: 0, head: "", date: x.date, free: false, tags: [], untagged: true, link: "", venue: "Lux Frágil" });
  console.log(`city: ${nights.length} club nights at ${new Set(nights.map((r) => norm(r.venue))).size} venues`);
  if (nights.length < 10) return null;

  const tally = <T,>(xs: T[], key: (x: T) => string, name: (x: T) => string) => {
    const m = new Map<string, { name: string; n: number }>();
    for (const x of xs) { const k = key(x); if (!k) continue; const e = m.get(k) ?? { name: name(x), n: 0 }; e.n++; m.set(k, e); }
    return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  };
  // Each night's own page: who plays, and the Instagram accounts it links (the same source the guides tag from).
  const details = await shotgunDetails(nights.map((r) => r.link).filter(Boolean));
  const handleOf = (name: string) => {
    for (const d of details.values()) { const t = d.tags.find((t) => norm(t.name) === norm(name) || norm(t.username) === norm(name)); if (t) return t.username; }
    return Object.entries(KNOWN).find(([k]) => norm(k) === norm(name) || (SPELLED[norm(k)] ?? k) === name)?.[1]; // our own verified list
  };
  const clubs = top(tally(nights, (r) => norm(r.venue), (r) => r.venue).filter((c) => c.n >= 2)).map((c) => ({ ...c, handle: handleOf(c.name) }));
  const plays: { artist: string; date: string }[] = [];
  for (const r of nights) for (const a of new Map((details.get(r.link)?.artists ?? []).map((a) => [norm(a.name), a.name])).values()) if (norm(a) && norm(a) !== norm(r.venue)) plays.push({ artist: a, date: r.date });
  for (const x of lux) for (const a of x.artists) plays.push({ artist: a, date: x.date });
  const djSeen = new Set<string>();
  const djs = top(tally(plays.filter((p) => { const k = `${norm(p.artist)}|${p.date}`; if (djSeen.has(k)) return false; djSeen.add(k); return true; }), (p) => norm(p.artist), (p) => p.artist)
    .filter((d) => d.n >= 2), 14).map((d) => ({ ...d, handle: handleOf(d.name) }));
  console.log(`city: ${plays.length} bookings read; on two nights or more: ${djs.map((d) => `${d.name} ${d.n}`).join(", ") || "nobody, or too many tied to list"}`);
  if (djs.length < 3) djs.length = 0; // one or two names are not a table
  const sounds = tally(nights, (r) => soundOf(r.tags), (r) => soundOf(r.tags));
  const paid = nights.map((r) => r.price).filter((p): p is number => p !== undefined && p > 0).sort((a, b) => a - b);
  const byDay = tally(nights, (r) => r.date, (r) => r.date)[0];
  const d0 = new Date(`${from}T12:00:00Z`), d1 = new Date(`${to}T12:00:00Z`);
  const label = `${d0.getUTCDate()} ${MON[d0.getUTCMonth()]} – ${d1.getUTCDate()} ${MON[d1.getUTCMonth()]}`;
  return {
    city, days, from, to, label, nights: nights.length, venues: new Set(nights.map((r) => norm(r.venue))).size, clubs, djs, sounds,
    price: { median: paid.length ? paid[Math.floor((paid.length - 1) / 2)] : undefined, free: nights.filter((r) => r.free && !r.price).length, paid: paid.length, min: paid[0], max: paid[paid.length - 1] },
    busiest: byDay ? { day: byDay.name, n: byDay.n } : undefined,
  };
}

// The post's text: the same figures as the slides, the accounts of who is in them, and how it was counted.
export function cityCaption(c: CityNumbers): string {
  const row = (r: CityRow) => `${r.n} · ${r.name}${r.handle ? ` @${r.handle}` : ""}`;
  return `${c.city} by numbers, ${c.label}: ${c.nights} club nights in ${c.venues} venues.${c.busiest && c.busiest.n > 3 ? ` The fullest date is ${dayName(c.busiest.day)}, with ${c.busiest.n}.` : ""}

MOST NIGHTS
${c.clubs.map(row).join("\n")}${c.djs.length ? `\n\nMOST BOOKED\n${c.djs.map(row).join("\n")}` : ""}

THE SOUND
${c.sounds.slice(0, 6).map((r) => `${r.n} · ${r.name}`).join("\n")}${c.price.median ? `\n\nThe middle ticket costs €${c.price.median}.` : ""}

Counted from the house and techno nights listed on Shotgun${c.city === "Lisbon" ? " and in Lux Frágil's own programme" : ""} on ${dayName(c.from)}. Nights sold elsewhere are not in it.`;
}
export const dayName = (d: string) => { const x = new Date(`${d}T12:00:00Z`); return `${x.getUTCDate()} ${MON[x.getUTCMonth()]}`; };

/* ---------- command line ---------- */
if (path.basename(process.argv[1] ?? "") === "city.ts") {
  const args = process.argv.slice(2);
  const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const city = (args.find((a) => /^(Lisbon|Porto)$/.test(a)) ?? "Lisbon") as "Lisbon" | "Porto";
  const r = await cityNumbers(city, { days: opt("--days") ? +opt("--days")! : undefined, listings: opt("--from") ? fs.readFileSync(opt("--from")!, "utf8") : undefined });
  console.log(JSON.stringify(r, null, 2));
}
