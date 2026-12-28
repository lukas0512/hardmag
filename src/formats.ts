// Special formats for the Portugal audience:
// - Weekend agenda (Fridays): the best electronic parties in Lisbon and Porto, from Shotgun and Lux Frágil.
// - Community poll (Tuesdays and Sundays): "who's the reference…", "best club…", debates; vote in the comments.
import fs from "node:fs";
import path from "node:path";
import { cleanHandle } from "./names.ts";
import { learnFromShotgun } from "./identity.ts";
import { z } from "zod";
import { chromium } from "playwright";
import { ROOT } from "./config.ts";
import { askClaudeJson } from "./write.ts";
import { UA } from "./fetch.ts";
import type { AgendaItem } from "./templates.ts";

/* ---------- Weekend agenda ---------- */

// Shotgun has genre pages for techno and house only: a night tagged just HARD TECHNO is on neither (KØMPLEX's
// Rage Rave, 25 December 2026, was left out of a guide that way). So the whole city's page is read too, and the
// pages of the main clubs, which list everything they do.
const SG = "https://shotgun.live/en";
const PAGES: { city: "Lisbon" | "Porto"; url: string; all?: boolean }[] = [
  ...(["Lisbon", "Porto"] as const).flatMap((city) => ["/techno", "/house", ""].map((g) => ({ city, url: `${SG}/cities/${city.toLowerCase()}${g}`, all: !g }))),
  ...["komplex", "ministerium-club", "harbour-music-shelter", "discoteca-nucleo", "titanic-sur-mer"].map((v) => ({ city: "Lisbon" as const, url: `${SG}/venues/${v}` })),
  ...["gare-porto", "gate-13", "switchclub"].map((v) => ({ city: "Porto" as const, url: `${SG}/venues/${v}` })),
];
export const MAIN_CLUBS = "KØMPLEX, Lux Frágil, Ministerium, Harbour Music Shelter, Núcleo and Titanic Sur Mer in Lisbon; Gare Porto, GATE 13 and Switch in Porto";
const OUR_TAGS = /TECHNO|HOUSE|GROOVE|BOUNCE|MINIMAL|INDUSTRIAL|SCHRANZ|DISCO|ELECTRO/;
const MONTHS = "JanFebMarAprMayJunJulAugSepOctNovDec";
// When a listing is, as a number to sort by (undated ones first).
const whenOf = (l: string) => { const m = l.match(/ (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})(?:, (\d{4}))? \| \d/); if (!m) return 0; const now = new Date(), mon = MONTHS.indexOf(m[1]) / 3; return ((m[3] ? +m[3] : now.getUTCFullYear() + (mon < now.getUTCMonth() - 1 ? 1 : 0)) * 12 + mon) * 31 + +m[2]; };

// pages: Shotgun's ?page=N is cumulative (about 3-4 days per page per genre); 3 covers a week.
// max: characters kept (what goes into a prompt); city.ts reads the lines itself and wants them all.
export async function scrapeListings(pages = 1, max = pages > 1 ? 30000 : 14000): Promise<{ shotgun: string; lux: string }> {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ userAgent: UA, locale: "en-GB" });
  const lines = new Map<string, string>(); // one line per event, whichever pages show it
  const read = async (pg: (typeof PAGES)[number]) => {
    const p = await ctx.newPage();
    try {
      const resp = await p.goto(pages > 1 ? `${pg.url}?page=${pages}` : pg.url, { waitUntil: "domcontentloaded", timeout: 40000 });
      await p.waitForTimeout(3000);
      for (let i = 0; i < 5; i++) {
        await p.mouse.wheel(0, 4000);
        await p.waitForTimeout(700);
      }
      const ev = await p.evaluate(() =>
        [...document.querySelectorAll('a[href*="/events/"]')].map((a) => `${(a as HTMLElement).innerText.replace(/\s+/g, " ").trim()} | ${(a as HTMLAnchorElement).href.split("?")[0]}`),
      );
      for (const e of ev) {
        const [link, text] = [e.split(" | ").pop()!, e.slice(0, e.lastIndexOf(" | "))];
        if (!/ \| \d/.test(text) || lines.has(link) || (pg.all && !OUR_TAGS.test(text.slice(text.lastIndexOf(" | "))))) continue;
        lines.set(link, `[${pg.city}] ${e}`);
      }
      if (!ev.length) console.warn(`  [agenda] ${pg.url}: no events (status ${resp?.status()}, title "${(await p.title()).slice(0, 60)}")`);
    } catch (e) {
      console.warn(`  [agenda] ${pg.url}: ${(e as Error).message.slice(0, 80)}`);
    }
    await p.close();
  };
  for (let i = 0; i < PAGES.length; i += 4) await Promise.all(PAGES.slice(i, i + 4).map(read));
  let lux = "";
  try {
    const p = await ctx.newPage();
    await p.goto("https://www.luxfragil.com/", { waitUntil: "networkidle", timeout: 40000 });
    await p.waitForTimeout(2000);
    lux = (await p.evaluate(() => document.body.innerText)).replace(/\n+/g, " / ").slice(0, 2500);
  } catch {}
  await browser.close();
  return { shotgun: [...lines.values()].sort((a, b) => whenOf(a) - whenOf(b)).join("\n").slice(0, max), lux };
}

const Ev = z.object({
  day: z.string().describe("e.g. FRI 21"),
  time: z.string().describe("e.g. 23:45"),
  name: z.string().describe("party name or headliners, short (max ~45 chars)"),
  venue: z.string(),
  price: z.string().optional().describe("e.g. €10, Free"),
  tags: z.string().optional().describe("1-2 genres, e.g. HARD GROOVE, HOUSE"),
});
const AgendaSchema = z.object({
  lisbon: z.array(Ev).max(8),
  porto: z.array(Ev).max(5),
  caption: z.string().describe("Instagram caption, 45 words at most: a hook line, then 1-2 sentences on the one or two nights you'd pick and why. No list (we add it), no hashtags, no question."),
  question: z.string().describe("the one thing worth knowing tonight, a fact not a question (unused in the caption)"),
  people: z.array(z.object({ name: z.string() })).describe("every venue in the picks (e.g. Lux Frágil, KØMPLEX, Ministerium, Gare Porto) plus artists and promoters named, so we can tag them"),
  hashtags: z.array(z.string()),
});
export type Agenda = z.infer<typeof AgendaSchema>;

export function weekendLabel(d = new Date()): { from: Date; to: Date; label: string } {
  const day = d.getUTCDay(); // 5 = Friday
  const from = new Date(d);
  from.setUTCDate(d.getUTCDate() + ((5 - day + 7) % 7));
  const to = new Date(from);
  to.setUTCDate(from.getUTCDate() + 2);
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const label = from.getUTCMonth() === to.getUTCMonth() ? `${from.getUTCDate()}–${to.getUTCDate()} ${m[to.getUTCMonth()]}` : `${from.getUTCDate()} ${m[from.getUTCMonth()]} – ${to.getUTCDate()} ${m[to.getUTCMonth()]}`;
  return { from, to, label };
}

// mode "tonight": only tonight's parties (posted in the evening on Fridays and Saturdays).
// mode "week": Monday to Thursday parties (posted Monday midday).
export async function writeAgenda(mode: "weekend" | "tonight" | "week" = "weekend"): Promise<(Agenda & { label: string }) | null> {
  const tonight = mode === "tonight" || mode === "week";
  const w = weekendLabel();
  const today = new Date();
  const dn = (d: Date) => `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]} ${d.getUTCDate()}`;
  const thu = new Date(today.getTime() + ((4 - today.getUTCDay() + 7) % 7) * 864e5);
  const { from, to, label } = mode === "tonight" ? { from: today, to: today, label: dn(today) } : mode === "week" ? { from: today, to: thu, label: `${dn(today)} – ${dn(thu)}` } : w;
  const when = mode === "week" ? `this week, ${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)} (Monday to Thursday nights)` : `tonight, ${from.toISOString().slice(0, 10)}`;
  const { shotgun, lux } = await scrapeListings();
  console.log(`agenda: ${shotgun.split("\n").filter(Boolean).length} Shotgun listings, Lux ${lux ? "ok" : "missing"}`);
  if (!shotgun && !lux) return null;
  const out = await askClaudeJson(
    AgendaSchema,
    tonight
      ? `Build HARDMAG's "${mode === "week" ? "This week" : "Tonight"} in Lisbon & Porto" guide: only parties ${when} (evening to the early hours). 3-6 for Lisbon, up to 4 for Porto. Write the caption like a friend telling you where to go ${mode === "week" ? "this week" : "tonight"}: a hook, the one or two nights you'd pick and why, with personality. The rest of these rules still apply:
We are HARDMAG: house and techno are our two pillars and weigh the same; fast groove, bouncy (bounce, hard house, hard groove) and hard techno are our signature lanes inside techno. Be fair: pick on merit, keep the mix varied (different venues and sounds). Use only what is in the listings below (names, venues, times, prices). Times in 24h. Order by day, then time.

Shotgun listings ([city] text | link):
${shotgun}

Lux Frágil programme (Lisbon):
${lux}`
      : `Build the HARDMAG weekend guide for Lisbon and Porto, ${label} (${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}, Friday to Sunday night).
We are HARDMAG: house and techno are our two pillars and weigh the same; fast groove, bouncy (bounce, hard house, hard groove) and hard techno are our signature lanes inside techno. Be a fair, independent curator: pick on merit (lineup, occasion, sound, value), no venue or promoter gets favours, and keep the mix varied (different venues and sounds, at most 2 nights from the same venue per city). The caption highlights the weekend's strongest nights, whoever runs them; don't build it around one club.
Pick the best electronic parties (house, techno, minimal, fast groove, bouncy/hard house, hard groove, hard techno), with a fair balance between house and techno nights, for a club-literate audience: credible lineups, good venues, anniversaries, special nights. 5-8 for Lisbon, up to 5 for Porto. Skip anything outside those dates, duplicates, kickboxing/wellness gimmicks, pure psytrance/EDM.
Use only what is in the listings below (names, venues, times, prices). Times in 24h. Order by day, then time.

Shotgun listings ([city] text | link):
${shotgun}

Lux Frágil programme (Lisbon):
${lux}`,
  );
  return out ? { ...out, label } : null;
}

export const agendaSlidesData = (a: Agenda): { lisbon: AgendaItem[][]; porto: AgendaItem[] } => ({
  lisbon: a.lisbon.length > 5 ? [a.lisbon.slice(0, Math.ceil(a.lisbon.length / 2)), a.lisbon.slice(Math.ceil(a.lisbon.length / 2))] : [a.lisbon],
  porto: a.porto,
});

/* ---------- The week ahead, by day and by sound (Monday) ---------- */

export const GENRES = ["HARD TECHNO", "FAST GROOVE", "BOUNCY", "TECHNO", "HOUSE", "MINIMAL"] as const;
export const CORE_GENRES = new Set<string>(["HARD TECHNO", "FAST GROOVE", "BOUNCY"]);
const WeekEv = z.object({
  date: z.string().describe("YYYY-MM-DD of the night it starts (an event at 02:00 belongs to the night before)"),
  time: z.string().describe("24h, e.g. 23:45"),
  name: z.string().describe("WHO plays: the artists, headliner first (max ~40 chars), e.g. 'Fenrick, Gaddam, GTH'. If no artist is named, the party name."),
  party: z.string().describe("the party/event name (e.g. 'Tutty Frutty', 'Ovelha Trax 5th Anniversary'), '' when the listing is just the lineup"),
  short: z.string().describe("the main act in max 14 characters for a departures board: artist names only, never the venue or the party, e.g. 'FENRICK', 'CASSIUS + AZM', 'XINOBI'. If no artist is named, the party name shortened."),
  headliner: z.string().describe("the main artist playing (exact spelling from the listing), or '' if none is named"),
  link: z.string().describe("the event's Shotgun link from the listing ('' for Lux Frágil)"),
  venue: z.string().describe("the venue's real name; never a city or 'TBA' (skip events without a venue)"),
  city: z.enum(["Lisbon", "Porto"]),
  price: z.string().optional().describe("e.g. €10, Free"),
  genre: z.enum(GENRES).describe("ONE main sound. BOUNCY = bounce, hard bounce, hard house, bouncy. FAST GROOVE = fast/hard groove, groovy fast techno. HARD TECHNO = hard techno, industrial, schranz. MINIMAL = minimal, micro house, rominimal. Otherwise TECHNO or HOUSE (tech house, deep, afro house count as HOUSE)."),
  pick: z.boolean().describe("true for HARDMAG's 2-3 picks of the week, false otherwise"),
});
const WeekSchema = z.object({
  events: z.array(WeekEv).max(28),
  caption: z.string().describe("45 words at most: a hook line, then 1-2 sentences on the picks and why, with personality. No list (we add it), no hashtags, no question."),
  question: z.string().describe("the one thing worth knowing about this week, a fact not a question, max ~16 words, e.g. 'Fenrick's only Lisbon date this winter is Saturday at KØMPLEX.' Never ask the reader anything."),
  people: z.array(z.object({ name: z.string() })).describe("venues of the picks plus artists and promoters named, so we can tag them"),
  hashtags: z.array(z.string()),
});
export type Week = z.infer<typeof WeekSchema> & { from: Date; to: Date; label: string };
export type WeekEvent = z.infer<typeof WeekEv>;

const DOW = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayLabel = (iso: string) => {
  const d = new Date(iso + "T12:00:00Z");
  return `${DOW[d.getUTCDay()]} ${d.getUTCDate()}`;
};

// mode "week" (Monday): today to Sunday. mode "weekend" (Thursday night): Friday to Sunday.
// mode "today": just today (the daily "Today" stories), day parties included.
export async function writeWeek(mode: "week" | "weekend" | "today" = "week", today = new Date()): Promise<Week | null> {
  const d0 = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const from = mode === "weekend" ? new Date(d0.getTime() + ((5 - d0.getUTCDay() + 7) % 7) * 864e5) : d0;
  const to = mode === "today" ? d0 : new Date(from.getTime() + ((7 - from.getUTCDay()) % 7) * 864e5);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const label = from.getUTCMonth() === to.getUTCMonth() ? `${from.getUTCDate()}–${to.getUTCDate()} ${MON[to.getUTCMonth()]}` : `${from.getUTCDate()} ${MON[from.getUTCMonth()]} – ${to.getUTCDate()} ${MON[to.getUTCMonth()]}`;
  const { shotgun, lux } = await scrapeListings(mode === "today" ? 1 : 3);
  console.log(`${mode}: ${shotgun.split("\n").filter(Boolean).length} Shotgun listings, Lux ${lux ? "ok" : "missing"}`);
  if (!shotgun && !lux) return null;
  const out = await askClaudeJson(
    WeekSchema,
    `${mode === "today" ? `Build HARDMAG's "Today in Lisbon & Porto" stories: the electronic parties on ${iso(from)} (${DOW[from.getUTCDay()]}), day parties and nights, listed per city.` : `Build HARDMAG's "This week in Lisbon & Porto": the electronic nights from ${iso(from)} (${DOW[from.getUTCDay()]}) to ${iso(to)} (${DOW[to.getUTCDay()]}), shown day by day and by sound.`}
We are HARDMAG: house and techno are our two pillars and weigh the same; fast groove, bouncy and hard techno are our signature lanes, minimal around them. Be a fair curator: pick on merit (lineup, occasion, sound, value), keep venues and sounds varied (at most 2 nights per venue per city), no favours. These are the cities' main clubs: ${MAIN_CLUBS}. Every night of our sounds at a main club on these dates goes in (up to the 2 per venue above) before any night at a smaller place.
Pick ${mode === "today" ? "every good party that day: up to 10 in Lisbon and up to 5 in Porto (fewer is fine on a quiet day; never pad with weak ones)" : mode === "weekend" ? "10-16 nights in total, up to 6 per night" : "14-24 nights in total, spread over the week (every night that has something good), up to 6 per day"}, Lisbon and Porto both covered (about a third in Porto when the listings allow). Balance the sounds: the best house nights (deep, disco, afro, minimal) get as much room as the best techno, fast groove, bouncy and hard techno nights. Skip duplicates, anything outside those dates, wellness/kickboxing gimmicks, pure psytrance or EDM.
Mark ${mode === "today" ? "1-2 picks of the day" : `2-3 picks${mode === "weekend" ? " of the weekend" : " of the week"}`}; the first pick should be the night with the most recognisable headliner. Use only what is in the listings below (names, venues, times, prices). Shotgun lists genres after the price: use them to choose the one main genre.

Shotgun listings ([city] text | link):
${shotgun}

Lux Frágil programme (Lisbon):
${lux}`,
  );
  if (!out) return null;
  const events = out.events
    .filter((e) => e.date >= iso(from) && e.date <= iso(to) && e.venue && !/^(tba|lisbo[an]|porto)\b/i.test(e.venue))
    .sort((a, b) => (a.date + (a.time < "12" ? "z" : "") + a.time).localeCompare(b.date + (b.time < "12" ? "z" : "") + b.time));
  return { ...out, events, from, to, label };
}

/* ---------- Community polls ---------- */

const POLLS = path.join(ROOT, "state", "polls.json");
const PollSchema = z.object({
  topic: z.string().describe("short id of the angle, e.g. 'pt-reference-dj'"),
  question: z.string().describe("max ~8 words, punchy, e.g. 'Phones on the dancefloor: yes or no?'"),
  highlight: z.array(z.string()).describe("1-2 words of the question to set in thin italic"),
  options: z.array(z.string()).min(2).max(4).describe("2-4 short options (names or positions), without letters or numbers in front"),
  context: z.string().describe("1-2 sentences, 35 words at most: what makes this worth arguing about right now (a fact, a number, what changed). Informative, not a request: never ask people to comment, vote, tag or share. No verdict."),
  cases: z.array(z.object({ side: z.string().describe("the position in 1-3 words, e.g. 'vinyl', 'a ban'"), argument: z.string().describe("its strongest argument in ONE sentence, max 22 words") })).min(2).max(2).describe("the two main sides, argued equally well and at the same length"),
  people: z.array(z.object({ name: z.string() })).describe("artists/clubs among the options, so we can tag them"),
  hashtags: z.array(z.string()),
});
// caption: built by us from the context and the two cases, so every poll reads the same way.
export type Poll = z.infer<typeof PollSchema> & { caption: string };

// state/poll-ideas.json: angles we asked for by hand, used first (one per poll), oldest first.
const IDEAS = path.join(ROOT, "state", "poll-ideas.json");
// The same question in other words: "fast-groove-or-bouncy" and "fast-groove-vs-bouncy", "best-time-to-arrive" and
// "When do you actually arrive at the club?". Compared by their telling words, against everything we ever asked.
const FILLER = new Set("the a an or vs and of in on at to for with is it its do does you your what when who which how best better good right now pt club clubs night out nov26 nominations actually really".split(" "));
const telling = (t: string) => new Set(t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !FILLER.has(w)).map((w) => w.replace(/(ing|ies|es|s|y)$/, "")));
export function askedBefore(poll: { topic: string; question: string }, used: string[]): string | undefined {
  const mine = [telling(poll.topic), telling(poll.question)];
  return used.find((u) => {
    const old = telling(u);
    return mine.some((m) => { const both = [...m].filter((w) => old.has(w)).length; return m.size > 0 && old.size > 0 && both / Math.min(m.size, old.size) >= 0.6; });
  });
}
export async function writePoll(verifiedNames: string[], angle = "", news: string[] = []): Promise<Poll | null> {
  const used: string[] = fs.existsSync(POLLS) ? JSON.parse(fs.readFileSync(POLLS, "utf8")) : [];
  const ideas: string[] = fs.existsSync(IDEAS) ? JSON.parse(fs.readFileSync(IDEAS, "utf8")) : [];
  const fromIdeas = !angle && ideas.length > 0;
  if (fromIdeas) angle = ideas[0];
  const ask = (again = "") => askClaudeJson(
    PollSchema,
    `Create a HARDMAG community poll for our audience in Portugal (house, techno, fast groove, bouncy, hard techno, club culture). It must be a question the scene is genuinely split on, backed by context, so people want to weigh in without being asked.
Start from something concrete the scene is dealing with right now, not from a timeless either/or ("vinyl or USB", "festival or club", "house or techno", "phones: yes or no" have all been asked, and nobody answers a question they have seen ten times). Best source: this week's stories below. Take one and ask the question it raises for people who go out in Portugal, or who play here: what they would pay, accept, change, give up or choose. It must be answerable in one second by somebody who never read the story.
This week's stories on HARDMAG (the only facts you may state in the context; name the fact, never "a recent story"):
${news.map((n) => `- ${n}`).join("\n") || "(none)"}
If none of them raises a real question, ask about the Portuguese scene itself (a room, a habit, a price, an hour, a sound), and keep the context to what everybody in the scene already knows: no invented figures.
Questions with names (clubs, festivals, artists) are welcome about one time in three.
${angle ? `Use exactly this angle: ${angle}\n` : ""}Already asked, in any wording (never again): ${used.join(", ") || "none"}.${again}
Be neutral: options must be a fair, representative set (the names people would actually argue about), never stacked to favour one club, artist or sound. Club polls in Lisbon should cover the main rooms across sounds (e.g. KØMPLEX, Lux Frágil, Ministerium, Planeta Manas). Mix angles: house, techno and club culture in general as much as fast groove, bouncy and hard techno. A poll carries no take from us: never hint at a preferred answer, in the context or in the cases.
Keep it short: the whole caption is the context plus one sentence per side. No middle-ground paragraph, no closing line.
Rules: when options are people, clubs or festivals, use only names from this verified list (exact spelling): ${verifiedNames.join(", ")}. Otherwise 3-4 short options (2-4 words each). Keep it respectful: celebrate, don't mock anyone.`,
  );
  let poll = await ask();
  let twin = poll && !angle ? askedBefore(poll, used) : undefined;
  if (poll && twin) {
    console.log(`  poll "${poll.question}" is "${twin}" again: asking for another`);
    poll = await ask(` Your last idea, "${poll.question}", is one of those ("${twin}"): a different subject this time.`);
    twin = poll ? askedBefore(poll, used) : undefined;
  }
  if (!poll) return null;
  if (twin) {
    console.log(`  poll "${poll.question}" is "${twin}" again: no poll`);
    return null;
  }
  if (poll.options.length === 1) poll.options = [];
  poll.options = poll.options.map((o) => o.replace(/^\s*[A-Ea-e1-5][).:\-]\s*/, "").trim());
  const caption = `${poll.context.trim()}\n\n${poll.cases.map((c) => `The case for ${c.side.trim().replace(/^the case for\s+/i, "")}: ${c.argument.trim()}`).join("\n")}`;
  if (fromIdeas) fs.writeFileSync(IDEAS, JSON.stringify(ideas.slice(1), null, 2) + "\n");
  fs.writeFileSync(POLLS, JSON.stringify([...used, poll.topic].slice(-300), null, 2) + "\n");
  return { ...poll, caption };
}

/* ---------- Shotgun pages: event image, artists and venues with their own Instagram links ---------- */
// Artists and venues link their Instagram on their Shotgun page themselves, so a handle found there is theirs.
// Cached in state/shotgun-handles.json (page url -> handle or "" when the page has none).
const SG_CACHE = path.join(ROOT, "state", "shotgun-handles.json");
// organizer: the "By …" line. moods: Shotgun's genre tags. start/end: ISO times (day or night party).
// space: CLUB, WAREHOUSE, OPEN AIR or ROOFTOP, from the page's own words (CLUB when it says nothing).
export type EventDetails = { image?: string; tags: { name: string; username: string }[]; artists: { name: string; url: string }[]; organizer?: string; moods: string[]; start?: string; end?: string; space: string };
const spaceOf = (text: string) =>
  /open[\s-]?air|ao ar livre|outdoor|jardim|garden|beach|praia/i.test(text) ? "OPEN AIR" : /rooftop|terra[cç]o/i.test(text) ? "ROOFTOP" : /warehouse|armaz[eé]m|industrial space|hangar/i.test(text) ? "WAREHOUSE" : "CLUB";
export async function shotgunDetails(links: string[]): Promise<Map<string, EventDetails>> {
  const cache: Record<string, string> = fs.existsSync(SG_CACHE) ? JSON.parse(fs.readFileSync(SG_CACHE, "utf8")) : {};
  const out = new Map<string, EventDetails>();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ userAgent: UA, locale: "en-GB" });
  const p = await ctx.newPage();
  const igOf = async (url: string) => {
    if (url in cache) return cleanHandle(cache[url]);
    let h = "";
    try {
      await p.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await p.waitForTimeout(1500);
      const igs: string[] = await p.evaluate(() => [...document.querySelectorAll('a[href*="instagram.com/"]')].map((a) => (a as HTMLAnchorElement).href));
      const own = igs.map((u) => cleanHandle(u.match(/instagram\.com\/([A-Za-z0-9._]+)/)?.[1])).find(Boolean);
      h = own ?? "";
    } catch {}
    cache[url] = h;
    return h;
  };
  for (const link of [...new Set(links.filter((l) => /shotgun\.live/.test(l)))]) {
    try {
      await p.goto(link, { waitUntil: "domcontentloaded", timeout: 30000 });
      await p.waitForTimeout(2000);
      const info = await p.evaluate(() => ({
        image: (document.querySelector('meta[property="og:image"]') as HTMLMetaElement | null)?.content ?? "",
        refs: [...new Map([...document.querySelectorAll('a[href*="/artists/"], a[href*="/venues/"]')].map((a) => [(a as HTMLAnchorElement).href, (a as HTMLElement).innerText.trim().split("\n")[0]])).entries()].slice(0, 10),
        ld: [...document.querySelectorAll('script[type="application/ld+json"]')].map((x) => x.textContent ?? "").find((x) => /"MusicEvent"|"Event"/.test(x)) ?? "",
        text: document.body.innerText,
      }));
      let ev: any = {};
      try {
        ev = JSON.parse(info.ld);
      } catch {}
      const moods = (/\nMood\n([\s\S]*?)\n(?:Location|Lineup|Line-up|Organi[sz]ed)/.exec(info.text)?.[1] ?? "").split("\n").map((x) => x.trim()).filter((x) => x && x.length < 24 && x === x.toUpperCase());
      const organizer = (ev.organizer?.name || /\nBy ([^\n]+)\n/.exec(info.text)?.[1] || "").trim() || undefined;
      const description = `${ev.description ?? ""} ${ev.location?.name ?? ""}`;
      const tags: EventDetails["tags"] = [];
      for (const [href, name] of info.refs) {
        const h = await igOf(href);
        if (h && name) learnFromShotgun(name, h, href);
        if (h && !tags.some((t) => t.username === h)) tags.push({ name: name || h, username: h });
      }
      const performers: string[] = (ev.performer ?? []).map((x: { name?: string }) => x.name ?? "").filter(Boolean);
      const artists = info.refs.filter(([h]) => h.includes("/artists/")).map(([url, name]) => ({ name, url }));
      for (const n of performers) if (!artists.some((a) => a.name.toLowerCase() === n.toLowerCase())) artists.push({ name: n, url: "" });
      out.set(link, { image: info.image || undefined, tags, artists, organizer, moods: [...new Set(moods)].slice(0, 6), start: ev.startDate, end: ev.endDate, space: spaceOf(description) });
    } catch (e) {
      console.warn(`  [shotgun] ${link}: ${(e as Error).message.slice(0, 80)}`);
    }
  }
  await browser.close();
  fs.writeFileSync(SG_CACHE, JSON.stringify(cache, null, 2) + "\n");
  return out;
}

// An artist's own portrait from their Shotgun page (og:image), for a guide's cover.
export async function shotgunPortrait(url: string): Promise<string | undefined> {
  const browser = await chromium.launch();
  try {
    const p = await (await browser.newContext({ userAgent: UA, locale: "en-GB" })).newPage();
    await p.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await p.waitForTimeout(1500);
    const img = await p.evaluate(() => (document.querySelector('meta[property="og:image"]') as HTMLMetaElement | null)?.content ?? "");
    return img && !/default|placeholder|logo/i.test(img) ? img : undefined;
  } catch {
    return undefined;
  } finally {
    await browser.close();
  }
}
