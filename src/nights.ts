// Shared by the guides (run.ts) and the daily "Today" stories (today.ts): fills each night with what its
// own Shotgun page says (who plays, the promoter, genres, start and end, the kind of space, Instagram
// accounts), and cuts a list of nights into story pages per day and city.
import { identify, known, spelling } from "./identity.ts";
import { nameKey } from "./names.ts";
import { spellNames } from "./people.ts";
import { storyDay, type Slide, type WeekItem } from "./templates.ts";
import { soundFor, STORY_BEATS, type Sound } from "./music.ts";
import type { EventDetails, WeekEvent } from "./formats.ts";

const key = nameKey;
const lisbonTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/Lisbon", hour: "2-digit", minute: "2-digit" });

/** One from each list in turn, up to n: every night gets its headliner tagged before any night gets its fifth name. */
export function inTurn(lists: string[][], n: number): string[] {
  const out = new Set<string>();
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i] && out.size < n) out.add(l[i]);
  return [...out];
}

export async function enrichNights(items: WeekItem[], listed: WeekEvent[], details: Map<string, EventDetails>) {
  for (const e of items) {
    const d = details.get(e.link ?? "");
    // Supporting artists (shown smaller than the headliner): the lineup on the event's Shotgun page,
    // else the names in the listing. They share the post, so they're our marketing.
    const fromPage = d?.artists.map((a) => a.name).filter(Boolean) ?? [];
    // A night listed under its party name ("Rave360 Girls Power", "Ovelha Trax 5th Anniversary"):
    // when its Shotgun lineup doesn't include that name, the lineup is who plays and the name is the party.
    const orig = listed.find((x) => x.link === e.link && x.date === e.date);
    if (fromPage.length && !fromPage.some((a) => key(e.name).includes(key(a)) || key(a).includes(key(e.headliner || e.name)))) {
      e.party = e.party || orig?.party || e.name;
      e.headliner = fromPage[0];
      e.name = fromPage.slice(0, 4).join(", ");
      e.short = fromPage[0].slice(0, 14);
    }
    const fromName = e.name.split(/\s*(?:,|&|\+| b2b | x | w\/| with )\s*/i);
    const head = e.headliner || fromName[0] || "";
    const seen = [key(head), key(e.venue), key(e.party ?? "")].filter(Boolean);
    const dup = (k: string) => !k || seen.some((x) => x.includes(k) || k.includes(x));
    e.support = [...fromPage, ...fromName].map((x) => x.trim()).filter((x) => { const k = key(x); if (x.length < 2 || dup(k)) return false; seen.push(k); return true; }).slice(0, 6);
    if (!e.headliner && head) e.headliner = head;
    // The page's own facts: who runs it, its sounds, when it ends, day or night, what kind of space.
    if (d) {
      if (d.organizer && !key(e.venue).includes(key(d.organizer).slice(0, 6))) e.organizer = d.organizer.split(/\s*\|\s*/).slice(0, 2).join(" | ");
      e.moods = d.moods.length ? d.moods : undefined;
      if (d.start) e.time = lisbonTime(d.start);
      if (d.end) e.end = lisbonTime(d.end);
      e.space = d.space;
    }
    const h = Number(e.time.slice(0, 2));
    e.daytime = /\d/.test(e.time) && h >= 6 && h < 18;
  }
  // Who they are: every name on the nights, in the open databases; the headliners we still can't confirm, on the web too.
  const warn = (e: Error) => console.warn(`  [identity] ${e.message.slice(0, 160)}`); // the guide goes out all the same
  const where = "club nights in Lisbon and Porto this week";
  await identify(items.flatMap((e) => [e.headliner ?? "", ...(e.support ?? []), e.venue]), where, { web: false }).catch(warn);
  await identify(items.flatMap((e) => [e.headliner ?? ""]), where).catch(warn);
  const reg = known();
  const of = (name?: string) => reg.get(key(name ?? ""))?.handle;
  for (const e of items) {
    const names = [e.headliner ?? "", ...(e.support ?? []), e.venue].filter(Boolean).map(spelling);
    Object.assign(e, spellNames({ name: e.name, party: e.party, headliner: e.headliner, support: e.support, venue: e.venue }, names));
    // Each account next to its own name: the headliner's, then the room's. The slide tags everybody.
    // Shotgun writes "MAYAN (PT)" where the lineup says "Mayan": on this night it is the same artist.
    const page = details.get(e.link ?? "")?.tags ?? [];
    const here = (name?: string) => of(name) ?? page.find((t) => key(t.name.replace(/\s*\([^)]*\)\s*$/, "")) === key(name ?? ""))?.username;
    e.artistHandle = here(e.headliner);
    e.venueHandle = here(e.venue);
    e.handles = [...new Set([e.artistHandle, ...(e.support ?? []).map(here), e.venueHandle, ...page.map((t) => t.username)].filter((h) => h !== undefined))];
  }
}

/** " @dvs1hush at Gare Porto @gareporto": the caption's mentions, each beside the name it belongs to. Picks first,
 *  then every headliner, then the rooms, each account once, up to `max` (Instagram allows 20 in a caption). */
export function nightMentions(items: WeekItem[], max: number): (e: WeekItem) => { artist: string; venue: string } {
  const used = new Set<string>(), who = new Set<WeekItem>(), room = new Set<WeekItem>();
  const take = (e: WeekItem, h: string | undefined, to: Set<WeekItem>) => { if (h && !used.has(h) && used.size < max) { used.add(h); to.add(e); } };
  const order = [...items].sort((a, b) => Number(!a.pick) - Number(!b.pick));
  for (const e of order) take(e, e.artistHandle, who);
  for (const e of order) take(e, e.venueHandle, room);
  return (e) => ({ artist: who.has(e) ? ` @${e.artistHandle}` : "", venue: room.has(e) ? ` @${e.venueHandle}` : "" });
}

const cityOf = (e: WeekItem) => (e.city === "Porto" ? "Porto" : "Lisbon");
export const PER_STORY = 4;

// Story pages for each night: per city, PER_STORY nights a page ("LISBON 1/2", "LISBON 2/2", "PORTO 1/1").
// Each page comes with the music for its clip (a permitted track, or our loop in the genre of its picks).
export function nightStories(slug: string, title: string, nights: [string, WeekItem[]][], issue: number | undefined, cta: { line: string; sub: string }): { slide: Slide; sound: Sound; handles: string[] }[] {
  const out: { slide: Slide; sound: Sound; handles: string[] }[] = [];
  for (const [d, xs] of nights) {
    for (const c of ["Lisbon", "Porto"]) {
      const ys = xs.filter((e) => cityOf(e) === c);
      const pages = Math.ceil(ys.length / PER_STORY);
      for (let p = 0; p < pages; p++) {
        const shown = ys.slice(p * PER_STORY, (p + 1) * PER_STORY);
        const best = [...shown.filter((e) => e.pick), ...shown];
        const sound = soundFor({ names: best.map((e) => e.headliner ?? ""), genres: best.map((e) => e.genre), seed: `${slug}-${d}-${c}-${p}`, beats: STORY_BEATS });
        out.push({
          sound,
          handles: inTurn(shown.map((e) => e.handles ?? []), 20),
          slide: storyDay(slug, title, d, c, shown, { page: p + 1, pages, total: ys.length, n: out.length }, issue, cta, 60 / sound.bpm),
        });
      }
    }
  }
  return out;
}
