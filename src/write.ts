// Editorial brain: picks the stories worth posting and writes them in HARDMAG's voice.
// Claude runs through the Claude Code CLI (`claude -p`), billed to your Claude subscription:
// locally it uses your logged-in Claude Code, on GitHub Actions the CLAUDE_CODE_OAUTH_TOKEN secret.
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { z } from "zod";
import { CONFIG, BRAND } from "./config.ts";
import type { Story } from "./fetch.ts";
import { shortenedNames } from "./names.ts";

const CLI = process.env.CLAUDE_BIN || "claude";
export const hasClaude = spawnSync(CLI, ["--version"], { stdio: "ignore" }).status === 0;

function jsonSchema(schema: z.ZodType) {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

// The model sometimes leaves JSON escapes (\\") inside string values; strip them.
function unescape(v: unknown): unknown {
  if (typeof v === "string") return v.replace(/\\(["'])/g, "$1");
  if (Array.isArray(v)) return v.map(unescape);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unescape(x)]));
  return v;
}

/** One isolated, tool-less Claude call that must return JSON matching `schema`. */
async function askClaude<T extends z.ZodType>(schema: T, system: string, prompt: string, effort: "low" | "medium", web = false): Promise<z.infer<T> | null> {
  const args = [
    "-p", "--output-format", "json",
    "--json-schema", JSON.stringify(jsonSchema(schema)),
    "--system-prompt", system,
    "--model", CONFIG.model, "--effort", effort,
    // Isolation: no tools, no MCP servers, plugins, skills or settings from this machine.
    // web: only Claude's own web search and page reader (for the news scout), nothing local.
    ...(web ? ["--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch"] : ["--tools", ""]),
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
    "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence",
  ];
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY; // never bill the API by accident: subscription only
  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn(CLI, args, { cwd: tmpdir(), env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), (web ? 12 : 5) * 60_000);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(stdout);
      let why = (stderr || stdout).slice(0, 500);
      try {
        const j = JSON.parse(stdout);
        why = `${j.subtype ?? ""} ${j.api_error_status ?? ""} ${j.result ?? ""} ${(j.errors ?? []).join("; ")}`.trim() || why;
      } catch {}
      reject(new Error(`claude exited ${code}: ${why}${stderr ? ` | stderr: ${stderr.slice(0, 300)}` : ""}`));
    });
    child.stdin.end(prompt);
  });
  const res = JSON.parse(out);
  if (res.is_error || res.subtype !== "success") throw new Error(`claude: ${res.result ?? res.subtype}`);
  const parsed = schema.safeParse(unescape(res.structured_output ?? JSON.parse(res.result)));
  return parsed.success ? parsed.data : null;
}

const KICKERS = [
  "NEWS", "RELEASE", "LINEUP", "FESTIVAL", "CLUB CULTURE", "SCENE",
  "GEAR", "INTERVIEW", "MIX", "IN MEMORIAM", "INDUSTRY", "NIGHTLIFE POLICY", "ARTIST SPOTLIGHT", "DID YOU KNOW",
] as const;

const VOICE = `You are the editor of ${BRAND.name} (${BRAND.handle}), an Instagram news magazine about techno, house and club culture, in English, in the spirit of Resident Advisor, Mixmag and underground scene magazines.
Audience: DJs, producers, ravers and club people worldwide. Priorities, high to low: underground techno & house (artists, labels, releases, clubs, scenes, festivals with credible lineups), what's on this week in Lisbon and Porto (parties, lineups, club nights, festivals), club culture and nightlife politics (closures, licensing, night mayors, safety), gear and production, industry. Low priority: EDM/mainstream pop-dance, celebrity gossip, sponsored content, ticket giveaways, listicles, generic "best of" roundups, minor software freebies and plugin deals.
We are HARDMAG: a club magazine for the whole dancefloor. HOUSE and TECHNO are our two pillars and weigh the same: house (deep, classic Chicago/NY, disco and edits, minimal and rominimal, afro and Lisbon's own batida/kuduro-house crossover, UK garage) gets as much attention as techno. Inside techno, fast groove, bouncy (bounce, hard house, hard groove) and hard techno are our signature sounds, but they never crowd out good house and techno stories. Judge every story on its merit and keep the feed varied in sound from one post to the next. We are independent and fair: no club, promoter or artist gets special treatment. KØMPLEX, Lux Frágil, Ministerium, Gare, Musicbox, Village Underground, Planeta Manas, Damas and the rest are all part of the beat, none above the others.
Main focus right now: PORTUGAL. Our audience is mostly in Portugal, so Lisbon, Porto and Portuguese artists, clubs, labels, festivals and nightlife come first. International stories qualify when they are big for house or techno (a legend, a landmark label or club, a record everyone will play, a scene-wide change) or have a Portugal angle.
Editorial beats we want in the mix every day (not only straight news):
- Lisbon & Portugal: clubs, festivals, Portuguese DJs/producers/labels (house and techno alike), nightlife policy in Lisbon and Porto. Portuguese-language sources are welcome: translate faithfully.
- What's on: lineups announced and big nights coming up in Lisbon and Porto this week and this weekend (who plays, where, when, price). Useful beats clever.
- House: legends and new names, labels (Defected, Rekids, Dirtybird, Hot Creations, Classic, Strictly Rhythm, Running Back, Rush Hour, Príncipe), residencies, records and remixes the house crowd will care about, Ibiza and the big house rooms when it matters.
- Techno: releases, labels, clubs and big sets; plus our signature lanes: fast groove and bouncy (artists like Hannah Laing, DJ Heartstring, Partiboi69) and hard techno (I Hate Models, Klangkuenstler, Sara Landry, Indira Paganotto, Dax J, 999999999, Funk Tribu, Nico Moreno), its parties, BPM wars and the arguments around it.
- AI and technology in electronic music: AI production tools, AI-generated tracks and labels, rights and royalties, only when it changes something for DJs and producers (skip routine plugin freebies and product updates).
- Debates and controversies the scene is arguing about: DJ fees and ticket prices, phone bans, ghost production, AI tracks, lineup backlash, club closures and licensing, drug policy, safety and harassment, festival ethics and sponsors. Report them straight from the facts and give each side its say; never manufacture outrage.
- Viral moments: whatever the scene is talking about today (a set, a statement, a clash, a record) when there is real reporting behind it.
- Useful pieces for the community: things a DJ, producer or raver can act on (new tools, rules that affect clubs, opportunities, context that explains a trend).
Mainstream music, pop and general culture stories only qualify when they clearly touch electronic music, clubs or these beats.
Personality: HARDMAG is a raver from Lisbon who has been on the dancefloor at 6am more times than they can count and runs the scene's news desk. Not a press-release machine. Talk to the reader like a friend at the bar: "you", short sentences, dry humour. A Portuguese word now and then where it falls naturally (malta, pista, noite), at most one per post, and not in every post.
House style (the same on every post, so the feed reads as one magazine):
- Concise first. One idea per sentence, plain words, active verbs, no warm-up. If a sentence can go without losing a fact, cut it. Respect the length given for each field: short and exact beats long and complete.
- Don't repeat yourself. Each extra slide (point) is a fact the headline and slide 2 don't have, and no detail is told at length twice. The caption is read on its own by people who never swipe: it states the news once, in its own words, naming who and what, and stops there instead of walking through the slides again.
- Specific beats vague: the names, dates, venues, cities, numbers, titles, prices and attributed quotes in the material ("82 hours on three floors at RSO", not "a long party"). Give a newcomer the one line of context they need (who the artist is, what the label or club is known for), from the material.
- Names are sacred. Every artist, label, club and festival is written in full, exactly as they write it themselves (capitals, accents, symbols, "DJ" included). Never a surname alone ("Kevin Saunderson", not "Saunderson"; "Charlotte de Witte", not "de Witte"), in headlines too: when there is no room, name fewer people, never half a name.
- When the material is thin, write less. Never pad.
- The take: one honest sentence on what the story means for the dancefloor in Portugal. Clearly opinion, never a new fact. It has its own field and we print it as "Our take: ...", so never write "Our take", "Take" or "Translation" yourself, and never put a take inside the caption.
- The caption opens with a hook: a surprising fact, a number or a strong claim backed by the material. Never "X has announced...".
- Never ask for engagement: no "comment", "tag a friend", "save this", "share", "let us know", "what do you think", no closing question, no 👇. People engage when the post gives them something: a fact they didn't know, a number that surprises, a clear take, what it changes for them (a date, a price, a place, a rule).
Voice: sharp, informed, warm, no hype words ("epic", "insane", "banger"), no corporate filler, no emojis in headlines, never invent facts. Use only facts present in the material you're given.`;

/* ---------- Step 1: pick ---------- */

const PickSchema = z.object({
  picks: z.array(z.object({
    id: z.string(),
    heat: z.number().int().min(1).max(10).describe("how much the scene will react right now: 10 = breaking or everyone is talking about it (big name, controversy, viral, several outlets on it), 5 = solid news, 1 = filler"),
    reason: z.string(),
  })),
});
export type Pick = { id: string; heat: number };

// How many different outlets are running the same story right now: the plainest sign that the scene is
// talking about it, and that it is true. Two titles are the same story when they share most of their
// telling words (names, numbers), whatever the language.
const STOP = new Set("the a an of in on at to for and or with from by is are as its his her their new news after over into this that announces announce announced reveals reveal revealed shares share de do da dos das em no na nos nas para por com um uma os as que se ao e o novo nova vai".split(" "));
const tokens = (t: string) => new Set(t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
export function outletCount(cands: Story[]): Map<string, number> {
  const toks = cands.map((s) => tokens(s.title));
  const out = new Map<string, number>();
  cands.forEach((s, i) => {
    const outlets = new Set([s.source]);
    cands.forEach((o, j) => {
      if (i === j || o.source === s.source) return;
      const shared = [...toks[i]].filter((w) => toks[j].has(w)).length;
      if (shared >= 3 && shared / Math.min(toks[i].size, toks[j].size) >= 0.5) outlets.add(o.source);
    });
    out.set(s.id, outlets.size);
  });
  return out;
}

/* ---------- never the same story twice ---------- */
export type Told = { headline: string; title?: string; at?: string; id?: string };
const shared = (a: string, b: string) => {
  const x = tokens(a), y = tokens(b), n = [...x].filter((w) => y.has(w)).length;
  return { n, part: n / Math.max(1, Math.min(x.size, y.size)) };
};
/** Two titles that share most of their telling words, in our words or in the outlet's. */
export const looksTold = (s: { headline?: string; title?: string }, told: Told[]): Told | undefined =>
  told.find((p) => [s.headline, s.title].some((a) => a && [p.headline, p.title].some((b) => { if (!b) return false; const o = shared(a, b); return o.n >= 3 && o.part >= 0.6; })));

/** An artist's piece that tells what an earlier one already told. Their name does not count: every piece has it.
 *  "Pete Tha Zouk climbed to DJ Mag's No. 37" went out four times between 23 November and 25 December 2026. */
export function sameFact(headline: string, before: string[], artist: string): string | undefined {
  const own = tokens(`${artist} dj mag lisbon lisboa portugal portuguese music techno house club scene`), left = (t: string) => new Set([...tokens(t.replace(/\bn(?:o\.?|umber) ?(\d+)|#(\d+)/gi, (_, a, b) => `number${a ?? b}`))].map((w) => w.replace(/s$/, "")).filter((w) => !own.has(w) && !own.has(`${w}s`)));
  const now = left(headline);
  return before.find((b) => { const old = left(b), n = [...now].filter((w) => old.has(w)).length; return n >= 2 || (n >= 1 && n / Math.max(1, Math.min(now.size, old.size)) >= 0.34); });
}

const RepeatSchema = z.object({
  stories: z.array(z.object({
    id: z.string(),
    told: z.number().int().describe("the number of the post that already told this story, 0 if none did"),
    verdict: z.enum(["new", "repeat", "development"]).describe("repeat = a reader of that post learns nothing that matters here: same event, same announcement, same strike, same record, whatever the outlet, the language or the angle. development = something happened AFTER that post and changes it (cancelled, sold out, a verdict, a death, a reopening): the new fact alone would make a headline. In doubt: repeat"),
  })),
});
/** The picked stories without those the page already told. The editor used to get the last 40 headlines and a request
 *  not to repeat them; the same CP strike still went out on 15 and on 17 December 2026, from two outlets. */
export async function dropRepeats<P extends { id: string }>(picks: P[], byId: Map<string, Story>, told: Told[]): Promise<P[]> {
  if (!picks.length || !told.length) return picks;
  const cands = picks.map((p) => byId.get(p.id)).filter((s): s is Story => Boolean(s));
  const r = hasClaude ? await askClaude(RepeatSchema, VOICE, `Our readers complain when we tell the same story twice. For each candidate, say whether one of our posts already told it.

OUR POSTS
${told.map((p, i) => `${i + 1}. ${p.at ? `${p.at.slice(0, 10)} ` : ""}${p.headline}${p.title && p.title !== p.headline ? ` (from: ${p.title})` : ""}`).join("\n")}

CANDIDATES
${cands.map((s) => `id=${s.id} | ${s.source} | ${s.published.toISOString().slice(0, 10)}\n  ${s.title}\n  ${s.summary.slice(0, 400)}`).join("\n")}`, "low").catch(() => null) : null;
  return picks.filter((p) => {
    const s = byId.get(p.id);
    if (!s) return true;
    const v = r?.stories.find((x) => x.id === p.id), like = looksTold({ title: s.title }, told);
    const out = v ? v.verdict === "repeat" : Boolean(like); // no answer from the editor: the words decide
    if (out) console.log(`  already told, dropped: ${s.title}  (our post: ${(v?.told ? told[v.told - 1] : like)?.headline ?? "?"})`);
    return !out;
  });
}

export async function pickStories(cands: Story[], recentHeadlines: string[], n: number, focus = "", learnings = ""): Promise<Pick[]> {
  if (!hasClaude) {
    // Heuristic: source weight first, then freshness.
    return [...cands].sort((a, b) => Number(!!b.feedImage) - Number(!!a.feedImage) || b.weight - a.weight || +b.published - +a.published).slice(0, n).map((s) => ({ id: s.id, heat: 5 }));
  }
  const outlets = outletCount(cands);
  const list = cands
    .map(
      (s) =>
        `id=${s.id} | ${s.source} [${s.beat ?? "club"}] | ${s.published.toISOString().slice(0, 16)} | ${s.feedImage ? "has photo" : "photo unknown"}${(outlets.get(s.id) ?? 1) > 1 ? ` | ON ${outlets.get(s.id)} OUTLETS` : ""}\n  ${s.title}\n  ${s.summary.slice(0, 280)}`,
    )
    .join("\n");
  const out = await askClaude(PickSchema, VOICE, `Candidate stories:\n${list}\n\nAlready posted recently (do not repeat these stories, even from another outlet):\n${recentHeadlines.join("\n") || "(none)"}\n\n${focus ? `This slot's theme: ${focus}\nStrongly prefer stories that fit this theme; only fall back to the best story overall if nothing on-theme is worth posting.\n\n` : ""}${learnings ? `How our own posts have done lately (small numbers: a hint for choosing between two good stories, never a reason to repeat a story or an artist):\n${learnings}\n\n` : ""}Pick the ${n} best stories to post next, best first, and rate each one's heat. We are a news channel: a story earns its place by being true, new and something people will pass on. Ask of each one "would a raver send this to a friend tonight?" and "is this a fact that happened, not a rumour or a promo?". A story marked ON 2+ OUTLETS is confirmed and travelling: rate it at least 2 points higher than you would alone. A rumour, a teaser with no confirmed fact, an "is X about to...?" piece or a sponsored announcement is heat 1-3 however big the name. Prefer what will get people talking and sharing: Lisbon and Porto first (including big nights and lineups coming up), then the strongest house and techno stories (big names, landmark labels and clubs, records people will play), fast groove, bouncy and hard techno, controversies, stories several outlets are covering at once. Rate useful news high too (heat 7+): a fact that changes what a DJ, a producer or a raver does this week, such as an update that breaks or fixes the players every club has, a recall, a drug or safety warning, a new rule, transport for a big night, tickets going on sale in Portugal. That is what has travelled furthest beyond our own followers. Keep the sound varied: don't pick only techno or only house. Rate crossovers high: club music landing in mainstream culture (video games like GTA, film and TV, fashion, sport, huge brands) travels far beyond the scene, as long as our artists, labels or clubs are at the centre of it. Mix the beats: when there are worthy candidates, include Lisbon/Portugal, house and techno, not only one lane. Rate low (heat 1-3): plugin freebies and product deals, generic crime or court news that only happens to involve a club door, press-release festival recaps with no news in them, and stories older than a day that everyone already covered. If the same story appears from several outlets, pick it once (prefer the outlet with the most detail). Skip anything off-topic for our audience. Return fewer than ${n} if fewer are worth posting.`, "low");
  return out ? out.picks.map((p) => ({ id: p.id, heat: p.heat })) : [];
}

/* ---------- Step 2: write ---------- */

const PostSchema = z.object({
  skip: z.boolean().describe("true if the material is too thin, off-topic, or not a real news story"),
  kicker: z.enum(KICKERS),
  headline: z.string().describe("max 8 words / 48 characters. Write it in sentence case (capitalise only the first word and proper names); we set it in heavy capitals over the photo. Who + active verb in the present tense + what: name the artist, club or place. No colon, no question, no quotation marks around a whole headline."),
  highlight: z.array(z.string()).describe("1-3 words copied exactly from the headline, set in thin italic: the key name"),
  body: z.array(z.string()).describe("slide 2, 2-3 paragraphs, 70 words at most in total. body[0] is the whole news in ONE sentence of max 24 words that makes sense on its own (it is set large, and Instagram often opens a carousel on this slide); it adds to the headline instead of repeating it. Then 1-2 short paragraphs (max 26 words each) with the next most important facts."),
  points: z.array(z.object({ title: z.string().describe("2-4 words, a label for the fact (a number, a name, a date), not a sentence"), text: z.string().describe("1-2 sentences, max 30 words") })).max(3).optional().describe("0-3 extra carousel slides, one fact each that is NOT in the headline or the body: why it matters, what changes for DJs, producers or clubs, what happens next. Only facts from the material. Leave empty for simple news: an empty list beats a filler slide."),
  article: z.array(z.string()).optional().describe("the website version: 4-6 paragraphs, 180-320 words, inverted pyramid, same facts only, with context a reader of a club-culture magazine would want. No headline, no source line."),
  people: z.array(z.object({ name: z.string() })).max(15).describe("EVERY artist, DJ, label, club, promoter and festival named anywhere in the headline, body, points or caption, most central first, artists before companies. We tag every one of them, so nobody may be missing. The full stage name exactly as they write it, capitals, accents and symbols included (DVS1, SNTS, KØMPLEX, Clara Cuvé), one entry per act ('A B2B B' is two entries)"),
  caption: z.string().describe("Instagram caption, 60 words at most: a hook line (max 100 characters), a blank line, then 1-2 sentences that say what happened, naming who and what (the artist, club, label, record, date or place), plus the one detail that matters most. It is read without the slides, so someone who only reads the caption must know the news. Concrete, never a riddle or a teaser. No take here (it has its own field), no question, no call to action, no hashtags, no source line. Spell the main artist, label, club or festival exactly as in people (we turn those names into @tags)."),
  take: z.string().describe("HARDMAG's take: ONE sentence, max 22 words, plain opinion on what this means for the dancefloor in Portugal, no new facts, no label in front (we add 'Our take:'). An empty string only when an opinion would be out of place (a death, an accident, a court case)."),
  hashtags: z.array(z.string()).describe("4-6 specific lowercase hashtags without #, e.g. techno, berghain, housemusic"),
  sound: z.enum(["HOUSE", "TECHNO", "HARD TECHNO", "FAST GROOVE", "BOUNCY", "MINIMAL", "CALM"]).optional().describe("the music that plays under this post: the sound of the artist, label, club or record it is about. FAST GROOVE = hard groove, fast groovy techno. BOUNCY = bounce, hard house. MINIMAL = minimal, deep, ambient-leaning, experimental. HOUSE = house in every form, disco, batida, garage. CALM only for a death, an accident, violence or a health warning. No clear sound (gear, politics, industry): TECHNO or HOUSE, whichever is closer"),
  release: z.object({ artist: z.string(), title: z.string() }).optional().describe("ONLY when the story is about one specific record that is out or announced (a single, EP, album, remix): the artist and the title exactly as they appear on streaming services, e.g. { artist: 'Solomun', title: 'Somebody Told Me (Solomun Remix)' }. Leave it out for every other story (line-ups, clubs, politics, a label signing with no named record)."),
});
export type WrittenPost = z.infer<typeof PostSchema>;

export async function writePost(s: Story, articleText: string): Promise<WrittenPost | null> {
  const material = articleText || s.summary;
  if (!hasClaude) {
    const words = s.title.split(/\s+/);
    return {
      skip: false,
      kicker: "NEWS",
      headline: words.length <= 12 ? s.title : words.slice(0, 12).join(" ") + "…",
      highlight: [],
      body: material ? [material.split(/(?<=[.!?])\s+/).slice(0, 3).join(" ").slice(0, 520)] : [],
      caption: `${s.title}\n\n${s.summary.slice(0, 300)}`,
      take: "",
      people: [],
      hashtags: ["techno", "housemusic", "clubculture", "electronicmusic"],
    };
  }
  const thin = material.length < 600
    ? `\n\nONLY THE HEADLINE AND A SHORT SUMMARY ARE AVAILABLE. Write a short, tight news brief: no "points", state only what the headline and summary say. Do not write what is or isn't announced, known or confirmed, don't describe artists' styles, and add no background you can't verify from this text. Short and exact beats long and padded.`
    : "";
  return askClaude(PostSchema, VOICE, `Write a ${BRAND.name} Instagram carousel post for this story.\n\nOutlet: ${s.source}\nOriginal title: ${s.title}\nURL: ${s.url}\n\nArticle text:\n${material}${thin}\n\nSlide 1 shows the kicker and headline over the photo. Slide 2 shows the body, its first sentence set large. Optional "points" become extra slides; use them only when the story has more facts worth a slide each. The long version goes in "article" (the full story on our website, in your own words, never copying sentences from the source), so the slides and the caption can stay short. Write everything in English. Stick strictly to the facts above; if a date, venue or name is not in the text, leave it out.`, "medium");
}

// Tags go inside the text, next to the name and never instead of it: "Kevin Saunderson (@kevinsaunderson)".
// The reader gets the artist's real name, the artist gets the notification. The first few are tagged where they
// are named; the others (and whoever the caption doesn't name) go together on their own line.
const INLINE_TAGS = 4;
export function inlineMentions(text: string, tags: { name: string; username: string }[]): { text: string; rest: string[] } {
  const rest: string[] = [];
  let inline = 0;
  for (const t of tags) {
    if (new RegExp(`@${t.username.replace(/\./g, "\\.")}(?![\\w.]*\\w)`, "i").test(text)) continue;
    const esc = t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^\\p{L}\\p{N}@#])(${esc}(?:['’]s)?)(?![\\p{L}\\p{N}])(?! \\(@)`, "u");
    if (inline < INLINE_TAGS && re.test(text)) { text = text.replace(re, (_, a, b) => `${a}${b} (@${t.username})`); inline++; }
    else rest.push(t.username);
  }
  return { text, rest };
}

// One caption shape for every story: hook and context, our take, where to read more, credits, hashtags.
export function buildCaption(p: WrittenPost, s: Story, articleUrl?: string, tags: { name: string; username: string }[] = [], photoCredit?: string): string {
  const hashtags = [...new Set(p.hashtags.map((h) => h.replace(/^#/, "").toLowerCase()))].slice(0, 6);
  // The slug can't be tapped in a caption and nobody types it: point to the site, the link is in the bio.
  const read = articleUrl ? `\n\nFull story → ${new URL(articleUrl).host.replace(/^www\./, "")} (link in bio)` : "";
  const credit = s.ig ? `@${s.ig}` : s.source;
  const { text, rest } = inlineMentions(p.caption.trim(), tags);
  // The label is ours, so it is the same on every post whatever the writer put in front.
  const opinion = (p.take ?? "").trim().replace(/^(our take|hardmag'?s take|take|translation)\s*[:–-]\s*/i, "");
  const take = opinion ? `\n\nOur take: ${opinion}` : "";
  const feat = rest.length ? `\n\n${rest.map((t) => `@${t}`).join(" ")}` : "";
  const own = s.source === BRAND.name;
  const credits = [own ? "" : photoCredit ? `Source: ${credit}` : `Source and photo: ${credit}`, photoCredit ? `📸 ${photoCredit}` : ""].filter(Boolean).join("\n");
  return `${text}${take}${feat}${read}${credits ? `\n\n${credits}` : ""}\n\n${hashtags.map((t) => `#${t}`).join(" ")}`;
}

// Facts checked by the code, not by a second opinion: every figure of three digits or more (years,
// prices, capacities, counts) and every name we are about to tag must be in the source material.
// A wrong year or an invented name is the fastest way for a news channel to lose its readers.
// Half names in what everybody reads first: "Saunderson, Craig honour Juan Atkins".
export const nameProblems = (p: WrittenPost): string[] =>
  shortenedNames({ "the headline": p.headline, "the caption": p.caption }, p.people.map((x) => x.name));

const digits = (t: string) => t.replace(/(\d)[.,\u00a0 ](?=\d{3}\b)/g, "$1");
const plain = (t: string) => t.replace(/[øØ]/g, "o").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ");
export function factProblems(p: WrittenPost, material: string): string[] {
  if (material.length < 200) return []; // nothing to check against (a brief from a headline is judged by the editor)
  const out: string[] = [];
  const src = digits(material), srcPlain = ` ${plain(material)} `;
  const text = [p.headline, ...p.body, ...(p.points ?? []).flatMap((x) => [x.title, x.text]), p.caption].join(" \n ");
  const year = new Date().getUTCFullYear();
  for (const n of new Set(digits(text).match(/\d{3,}/g) ?? [])) {
    if (src.includes(n) || [year, year + 1].includes(Number(n))) continue;
    out.push(`the figure ${n} is not in the source: use the source's own figure or leave it out`);
  }
  for (const who of p.people) {
    const name = plain(who.name).trim();
    if (name.length < 3 || srcPlain.includes(` ${name} `) || plain(text).includes(name) === false) continue;
    const last = name.split(" ").filter((w) => w.length > 3).pop();
    if (last && srcPlain.includes(` ${last} `)) continue;
    out.push(`"${who.name}" is not named in the source: remove it or use the name exactly as the source writes it`);
  }
  return out;
}

// House lengths, checked by the code (the writer's own counting can't be trusted). A little slack over
// the lengths asked for in the schema, so only real overruns send a draft back for a rewrite.
const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
export function lengthProblems(p: WrittenPost): string[] {
  const out: string[] = [];
  const over = (what: string, n: number, max: number, unit = "words") => {
    if (n > max) out.push(`${what} is ${n} ${unit}: cut it to ${max} or fewer`);
  };
  over("the headline", words(p.headline), 9);
  over("the headline", p.headline.length, 56, "characters");
  over("the first body paragraph (one sentence, set large on slide 2)", words(p.body[0] ?? ""), 28);
  over("the body", words(p.body.join(" ")), 80);
  if (p.body.length > 3) out.push(`the body has ${p.body.length} paragraphs: 3 at most`);
  (p.points ?? []).forEach((pt, i) => {
    over(`point ${i + 1}'s title`, words(pt.title), 5);
    over(`point ${i + 1}'s text`, words(pt.text), 36);
  });
  over("the caption", words(p.caption), 70);
  over("the take", words(p.take ?? ""), 26);
  if (/\b(our take|translation)\s*:/i.test(p.caption)) out.push("the caption contains a take: move it to the take field (one sentence) and keep the caption to hook + context");
  return out;
}

/* ---------- Original content: Artist Spotlight ---------- */

// What we already published about somebody: "DJ Marfox took his name from Star Fox" went out twice in a month.
const toldLine = (told: string[]) => (told.length ? ` We already published these about this artist, so build the piece on something else, and set skip=true if nothing else is worth telling: ${told.map((h) => `"${h}"`).join("; ")}.` : "");
export async function writeSpotlight(artist: { name: string; handle: string; lane: string }, material: string, told: string[] = []): Promise<WrittenPost | null> {
  if (!hasClaude) return null;
  return askClaude(PostSchema, VOICE, `Write an original ${BRAND.name} "Artist Spotlight" carousel about ${artist.name} (${artist.lane}, Instagram @${artist.handle}).
Goal: a piece the artist and their fans will be proud to share, that also introduces them to new listeners. Warm, specific and scene-literate, never fan-girl hype.

Recent coverage of ${artist.name} from music outlets (may be empty):
${material || "(none in our feeds right now)"}

Rules for facts: use concrete facts (releases, labels, events, dates, numbers) only if they appear in the coverage above. Beyond that, you may describe only well-established, widely known things about the artist's sound, style and role in the scene that you are certain of. Never invent releases, gigs, collaborations, dates or quotes. If you do not know enough about this artist to write accurately, set skip=true.${toldLine(told)}

Format: kicker ARTIST SPOTLIGHT. Headline: the artist's name plus the one thing that makes them worth knowing, as a statement with a verb (put the artist's name in highlight). Body (slide 2): body[0] says who they are and why they matter in one sentence, then one short paragraph on their sound. Points (2-3 slides): one concrete fact each from the coverage (a record, a label, a room, a year), titled with that fact, never generic titles like "The sound" or "Why now". "article" is the website version and carries the full career; the caption carries only the hook and the two facts a new listener needs. "people" must include ${artist.name}.`, "medium");
}

/* ---------- Quality gate: a second editor reviews every post before it goes out ---------- */

const ReviewSchema = z.object({
  interest: z.number().int().min(1).max(10).describe("would a techno/house fan in Portugal stop scrolling and read this? 10 = must-read, 5 = fine but forgettable, 1 = filler"),
  accuracy: z.number().int().min(1).max(10).describe("every fact in the post is supported by the source material; 10 = fully supported, below 7 = something is invented, wrong or overstated"),
  hook: z.number().int().min(1).max(10).describe("strength of the headline and the caption's first line"),
  verdict: z.enum(["publish", "rewrite", "reject"]).describe("reject when the story itself is not interesting enough for our audience, no matter how it is written"),
  problems: z.array(z.string()).describe("concrete issues: unsupported claims, dull angle, weak hook, hype words, repetition, wrong tone"),
  fixes: z.string().describe("specific instructions to make it sharper and more interesting, if rewriting"),
});
export type Review = z.infer<typeof ReviewSchema>;

const CRITIC = `You are the strict chief editor of ${BRAND.name}, an Instagram magazine for techno, house and club culture, focused on Portugal. You review drafts before they are published. You care about two things: it must be genuinely interesting to people in the scene, and every fact must be true to the source. Be demanding: most drafts should need at least one improvement, and boring stories should be rejected. We publish news, so truth comes first: a claim the source only reports as a rumour, a plan or somebody's opinion must be written as that ("says", "plans to", "according to"), never as a done fact; a headline may not promise more than the source confirms; a story that is only speculation is a reject. The headline, the body, the caption and every point must tell ONE consistent story: the same names, dates, places and numbers everywhere, and the headline's subject must be the subject of the caption too. Any contradiction between them is an accuracy fault. So is a name that is wrong or cut short: artists, labels, clubs and festivals appear in full and as they write them, never by surname alone, headline included. Penalise thin, vague or generic writing: a draft must use the concrete specifics available in the source (names, dates, places, numbers, titles) and explain why it matters; ask for the missing specifics in your fixes. Penalise engagement bait (asking people to comment, tag, save, share or vote, closing questions, 👇): remove it in your fixes. Judge interest by the story, not by length: when the source is only a headline and summary, a short brief is right, as long as every claim is in the source (penalise invented context, not brevity). An Artist Spotlight is evergreen by design: it needs specifics from the material (releases, labels, clubs, moments), not a news peg.
House format, the same on every post. Send a draft back (verdict "rewrite") when it breaks it: headline max 8 words with an active verb; body[0] is the whole news in one sentence (max 24 words) and the body is 70 words at most; each point is one fact that is not in the headline or body (max 30 words); the caption is a hook line plus 1-2 sentences (60 words at most); the take is a separate single sentence of opinion (max 22 words) with no new facts. The caption is read alone, so it MUST name who and what happened: sharing that core fact with the slides is right, a vague or teasing caption that names nobody is a fault. What to cut: a detail told at length twice, the same number three times, a point that repeats the body, sentences that carry no fact, two sentences where one does. Your fixes make the draft shorter or sharper, never vaguer: never ask to remove the name or the main fact from the caption.
Scoring: interest is about the story itself, hook about the headline and the caption's first line, accuracy about the facts. Format faults (length, repetition) go in problems and fixes and make the verdict "rewrite", but they never lower interest or accuracy. When a draft is accurate, on format and as sharp as the material allows, say "publish": don't invent a rewrite.`;

export async function reviewPost(p: WrittenPost, material: string, origin: string): Promise<Review | null> {
  if (!hasClaude) return null;
  const draft = JSON.stringify({ kicker: p.kicker, headline: p.headline, body: p.body, points: p.points, caption: p.caption, take: p.take, people: p.people.map((x) => x.name) }, null, 1);
  return askClaude(ReviewSchema, CRITIC, `Origin: ${origin}\n\nSource material:\n${material || "(no source text: the draft must stay within widely known facts)"}\n\nDraft:\n${draft}\n\nScore it and decide.`, "medium");
}

export async function rewritePost(p: WrittenPost, material: string, origin: string, r: Review): Promise<WrittenPost | null> {
  if (!hasClaude) return null;
  return askClaude(PostSchema, VOICE, `Rewrite this ${BRAND.name} post following the chief editor's notes. Keep only facts supported by the source material, and keep every field within its length: when a note asks for more, cut something weaker to make room.\n\nOrigin: ${origin}\n\nSource material:\n${material || "(none)"}\n\nCurrent draft:\n${JSON.stringify(p)}\n\nChief editor's problems:\n- ${r.problems.join("\n- ")}\n\nFixes requested:\n${r.fixes}`, "medium");
}

/* ---------- Reel script ---------- */
// A reel is read at a glance, one idea per screen, so it gets its own words instead of the article's sentences.
const ReelSchema = z.object({
  angle: z.string().describe("before you write anything else: the one thing in this post that would make someone who has never heard of the artist stop scrolling. The surprise, the stake, the contrast or the number, in one sentence. The whole script is built to deliver it"),
  hook: z.array(z.string()).min(2).max(4).describe("the headline cut into 2-4 stacked lines of one to three words (14 characters at most a line): the same words in the same order, the artist's, club's or label's name on a line of its own when it fits"),
  facts: z.array(z.object({
    key: z.string().describe("the fact as one stamp, 10 characters at most: a year, a number, a sum of money, a place or a name from the post (1999, £1,000, 3 DECKS, HAWAII). Never a sentence, never a generic word like NEWS or FACT"),
    line: z.string().describe("ONE plain sentence, 11 words at most, that makes the stamp make sense to someone who has not read the post"),
    tag: z.string().describe("what kind of fact this is, as a label in capitals, 12 characters at most: WHO, WHERE, WHEN, HOW MUCH, THE RECORD, THE LINE-UP, THE NUMBER, WHY NOW, WHAT'S NEXT. A different one on each screen. An empty string when none fits"),
    quote: z.string().describe("ONLY when the post itself quotes somebody on this fact: their words copied exactly as the post has them between double quotation marks, 4 to 16 words (a whole sentence or clause, never reworded, never trimmed in the middle). Otherwise an empty string. Never our own words, never a paraphrase, never a song or record title"),
    by: z.string().describe("who said the quote, exactly as the post names them, 22 characters at most. An empty string when there is no quote"),
  })).min(2).max(3).describe("the 3 facts that tell the story best, in story order: the set-up, the turn, the pay-off (what it led to, or what happens next)"),
  take: z.string().describe("our take in 10 words at most: a statement, no question. An empty string when the post has no take"),
  say: z.object({
    hook: z.string().describe("the opening, 16 words at most, one sentence or two short ones. It starts in the middle of the story, on the most striking true thing (the angle): something that happened, a contrast, a number. The name is in the first breath. Never the headline read aloud, never background first, never a question, never 'breaking' or 'big news'"),
    facts: z.array(z.string()).describe("one spoken line per fact screen, in the same order, 16 words at most each (one sentence, or a short one and its punch). Told to a friend at the bar, in whole sentences with a verb, joined the way people talk (when, so, because, and then), never as notes ('November twenty-second, The Lincoln Factory, Detroit.' is a note; 'They said goodbye to him in Detroit, at the Lincoln Factory' is talking). The first sets it up, the second turns it (but, until, then, instead, meanwhile), the last pays it off or says what happens next. Each adds something new, with its name, number or date, and makes the next one wanted. None repeats the hook"),
    take: z.string().describe("our take as the closing punchline, 12 words at most: a point of view someone could disagree with, said plainly. An empty string when there is no take"),
  }).describe("the narration: what the presenter says while each screen is up. Written for the ear: short everyday words, contractions, active verbs, numbers the way people say them (twenty hours, nineteen ninety-nine, a thousand pounds), no symbols, no brackets, no abbreviations a listener would not know. Rhythm: most lines are ONE flowing sentence the voice can ride to the end; at most one line in the whole script is broken into two for effect. The voice stops at every full stop, so a script of fragments sounds like a robot reading a list. A date only when the story turns on it, and then the year or the month, not both; at most two names in a line. It has to sound like somebody telling a friend the best story they heard all week: talking to you, setting the scene in a breath, holding the surprise for the end of the sentence, reacting where a person would react (in fresh words, never a stock phrase like 'you won't believe'). One exclamation mark at most, where a person really would raise their voice; one short question at most, in the middle, when the story itself raises it. The feeling comes from the facts, never from empty hype words (epic, insane, legendary, iconic). Only facts from the post"),
});
type ReelWords = z.infer<typeof ReelSchema>;

// A figure on a stamp must be the post's own: as digits, or as the word the post uses for it ("fourth" -> 4).
// "Nobody reported it" is not "0 REPORTS".
const NUMBER_WORDS: Record<string, string[]> = { "0": ["zero"], "1": ["one", "first", "once"], "2": ["two", "second", "twice", "double"], "3": ["three", "third", "triple"], "4": ["four", "fourth"], "5": ["five", "fifth"], "6": ["six", "sixth"], "7": ["seven", "seventh"], "8": ["eight", "eighth"], "9": ["nine", "ninth"], "10": ["ten", "tenth"], "11": ["eleven"], "12": ["twelve", "dozen"], "20": ["twenty"], "30": ["thirty"], "40": ["forty"], "50": ["fifty"], "100": ["hundred"], "1000": ["thousand"] };
function inventedFigure(key: string, postText: string): string | undefined {
  const text = postText.toLowerCase().replace(/(\d)[,.](?=\d{3}\b)/g, "$1");
  for (const m of key.replace(/(\d)[,.](?=\d{3}\b)/g, "$1").matchAll(/\d+(?:[.,]\d+)?/g)) {
    const n = m[0].replace(",", ".");
    const asDigits = new RegExp(`(^|[^\\d.])${n.replace(".", "[.,]")}(?![\\d])`).test(text);
    const asWord = (NUMBER_WORDS[n] ?? []).some((w) => new RegExp(`\\b${w}\\b`).test(text));
    if (!asDigits && !asWord) return m[0];
  }
}

// Where a voice would stop. In December 2026 our narrations were written as notes ("November twenty-second, The
// Lincoln Factory, Detroit.") and the voice stopped 8 to 13 times in half a minute.
const stops = (t: string) => t.split(/[.!?]+(?=\s|$)|\s[–—]\s|[;:]\s/).filter((x) => /\p{L}/u.test(x)).length;
function choppy(lines: string[]): string[] {
  const out: string[] = [], said = lines.filter(Boolean);
  said.forEach((l) => { if (stops(l) > 2) out.push(`"${l}" is ${stops(l)} separate pieces: tell it as one flowing sentence, two at most`); });
  const broken = said.filter((l) => stops(l) === 2);
  // The same figure in two lines is the same fact told twice (a thin story stretched over three screens).
  // A year (nineteen ninety-nine, twenty nineteen) is not such a figure.
  const figures = said.map((l) => new Set(l.toLowerCase().replace(/\b(nineteen|twenty)[ -]\p{L}+(ty|teen)\b([ -](one|two|three|four|five|six|seven|eight|nine)\b)?/gu, "").match(/\b(eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b/g) ?? []));
  figures.forEach((a, i) => figures.slice(i + 1).forEach((b) => { const twice = [...a].find((w) => b.has(w)); if (twice) out.push(`the figure with "${twice}" is said in two lines: say it once, and if there is nothing else to tell, use two fact screens instead of three`); }));
  const big = (l: string) => new Set(l.toLowerCase().match(/\p{L}{5,}/gu) ?? []);
  said.forEach((a, i) => said.slice(i + 1).forEach((b) => { const both = [...big(a)].filter((w) => big(b).has(w)); if (both.length >= 3) out.push(`"${a}" and "${b}" tell the same thing (${both.join(", ")}): the second must add something new, or the first must hold it back`); }));
  if (broken.length > 2) out.push(`${broken.length} spoken lines are broken in two (${broken.map((l) => `"${l}"`).join(", ")}): keep the one or two that earn it and join the others`);
  return out;
}

const reelProblems = (r: ReelWords, headline: string, postText = "", style = true): string[] => {
  const flat = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const out: string[] = [];
  if (flat(r.hook.join(" ")) !== flat(headline)) out.push("hook: must be the headline's own words in the same order, only cut into lines");
  for (const l of r.hook) if (l.length > 16) out.push(`hook line "${l}" is longer than 14 characters`);
  for (const f of r.facts) {
    if (f.key.length > 12) out.push(`key "${f.key}" is longer than 10 characters`);
    const made = postText ? inventedFigure(f.key, postText) : undefined;
    if (made) out.push(`key "${f.key}": the post never gives the figure ${made}; use a figure, name or place the post states`);
    if (words(f.line) > 13) out.push(`line "${f.line}" is longer than 11 words`);
  }
  if (words(r.take) > 12) out.push("take is longer than 10 words");
  if (words(r.say.hook) > 18) out.push("say.hook is longer than 16 words");
  if (/\?/.test(r.say.hook)) out.push("say.hook must not be a question");
  if (r.say.facts.length !== r.facts.length) out.push(`say.facts must have one sentence per fact screen (${r.facts.length})`);
  r.say.facts.forEach((f, i) => { if (words(f) > 18) out.push(`say.facts[${i}] is longer than 16 words`); });
  const told = [r.say.hook, ...r.say.facts, r.say.take].join(" ");
  const hype = told.match(/\b(epic|insane|legendary|iconic|unbelievable|mind-?blowing|game-?chang\w+|you won'?t believe)\b/i);
  if (hype) out.push(`the narration uses "${hype[0]}": no empty hype words, let the facts carry the feeling`);
  if ((told.match(/!/g) ?? []).length > 1) out.push("the narration has more than one exclamation mark: keep the one that is earned");
  if ((told.match(/\?/g) ?? []).length > 1) out.push("the narration has more than one question: keep one at most, in the middle");
  if (words(r.say.take) > 14) out.push("say.take is longer than 12 words");
  if (style) out.push(...choppy([r.say.hook, ...r.say.facts, r.say.take]));
  for (const f of r.facts) if (/^(tbc|tba|n\/a|\?+|soon|new)$/i.test(f.key.trim())) out.push(`key "${f.key}" tells nobody anything: use a name, a place or a figure from the post`);
  if (/[#@€£$%&/()\[\]]|https?:/.test([r.say.hook, ...r.say.facts, r.say.take].join(" "))) out.push("the narration has symbols a voice can't say: write them as words");
  return out;
};
// Nothing is said over the end card: it shows the address, and the last thing heard is the punchline. Every reel used
// to end on "Full story on hardmag dot P T", four seconds of the same words in half a minute.
export const REEL_SIGN_OFF = "";

// A second pair of ears: somebody who only hears it. The writer knows the post; the listener does not.
const EarSchema = z.object({
  lost: z.string().describe("the first point where a listener who knows nothing about this would lose the thread, or feel a list being read out; 'nowhere' when it holds"),
  hook: z.string(), facts: z.array(z.string()), take: z.string(),
});
async function byEar(r: ReelWords, headline: string, postText: string): Promise<ReelWords> {
  const e = await askClaude(EarSchema, VOICE, `You produce a radio show. This is the narration of a 25-second story, and the listener hears it once, on a phone, knowing nothing. Listen to it in your head from start to end, then give back the version you would put on air.

What you fix: a line that does not follow from the one before; a name dropped without saying who or what it is; notes instead of sentences; a weak or vague close; a word nobody says out loud; the same word twice. What you keep: every fact, name and number exactly as true as it is, the order of the lines, one line per screen, and a line that already works. The opening must make sense alone, and it must hold the most striking thing in the story, which is this: ${r.angle} Never trade that for background (who died, who is from where, what year it was): the background goes in half a clause or in the next line. The close is an opinion a person could hold, not a summary: tighten the one you were given, never replace its claim with another.
Limits: hook 16 words, each fact 16 words, take 12 words. Whole flowing sentences: at most one line in the script broken in two. No questions in the hook, no hype words, no calls to action, numbers written as words. Nothing that is not in the post, and what people did stays exactly what the post says they did: somebody who "performed" a song did not necessarily sing it, somebody who "played" did not headline.

THE POST
${postText}

THE NARRATION
hook: ${r.say.hook}
${r.say.facts.map((f, i) => `fact ${i + 1} (on screen: ${r.facts[i]?.key} / ${r.facts[i]?.line}): ${f}`).join("\n")}
take: ${r.say.take || "(none: leave it empty)"}`, "medium").catch(() => null);
  if (!e || e.facts.length !== r.say.facts.length || !e.hook.trim() || Boolean(e.take.trim()) !== Boolean(r.say.take.trim())) return r;
  const next = { ...r, say: { hook: e.hook, facts: e.facts, take: e.take } };
  const wrong = reelProblems(next, headline, postText, false);
  if (!wrong.length) { // never choppier than what it replaces
    const before = choppy([r.say.hook, ...r.say.facts, r.say.take]), after = choppy([e.hook, ...e.facts, e.take]);
    if (after.length > before.length) wrong.push(after[0]);
  }
  if (wrong.length) console.log(`  [reel] the ear's version is not used: ${wrong[0]}`);
  return wrong.length ? r : next;
}

// Somebody's words go on screen only as the post has them: inside double quotation marks, word for word,
// said by someone the post names. Anything else is dropped (the fact keeps its stamp and its sentence).
function quoteOf(f: { quote: string; by: string }, postText: string): { text: string; by: string } | undefined {
  const flat = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const q = flat(f.quote), by = f.by.trim();
  if (!q || !by || by.length > 26 || words(f.quote) < 4 || words(f.quote) > 18) return;
  const said = [...postText.matchAll(/["\u201C]([^"\u201C\u201D]{8,400})["\u201D]/g)].map((m) => flat(m[1]));
  if (!said.some((s) => ` ${s} `.includes(` ${q} `)) || !flat(postText).includes(flat(by))) return;
  return { text: f.quote.trim().replace(/^["\u201C]|["\u201D]$/g, ""), by };
}

export async function writeReel(p: { kicker: string; headline: string; body: string[]; points?: { title: string; text: string }[]; take?: string }): Promise<{ hook: string[]; facts: { key: string; line: string; tag?: string; quote?: { text: string; by: string } }[]; take?: string; say: { hook: string; facts: string[]; take?: string; end: string } } | null> {
  if (!hasClaude) return null;
  const prompt = `Cut this HARDMAG post into the script of a narrated Reel of about 30 seconds. Think of the best half-minute of music radio: a presenter who loves this scene telling one story so well that a stranger stays to the end. It is told, not read out. A voice tells the story while the screens show it, one idea per screen.

How a story holds people:
- It opens in the middle of the action, on the most striking true thing, and makes them want the rest.
- Every line gives something new and concrete (a name, a number, a place, a date) and leans into the next one.
- It turns once: a but, an until, a meanwhile. A flat list of facts loses people by the second screen.
- It lands: what this led to or what happens next, and then our take as the punchline.
Find the angle first (the field "angle"), then write everything to deliver it.

- hook: the headline, cut into stacked lines.
- facts: three screens, each a scene of its own (two when the post only has two real facts: a short reel beats a fact told twice). Each has a label that says what kind of fact it is (WHO, WHERE, HOW MUCH), a stamp (a year, a number, a sum, a place, a name) and one short sentence that explains it. Tell them in the order of the story, so the three screens read as one. When the post quotes somebody, one screen (one at most) may carry their exact words: then its spoken sentence says who said it and what it means, in our words.
- take: our take from the post, tightened.
- say: the narration. The storyteller is leaning in: someone who was at the party, heard the best story of the week and is telling you first. Keen and warm, talking to one person, never reading out, never shouting. The opening hooks with the angle. Then one line per fact screen, each adding something, flowing into the next (and, but, so, which means), with the surprise held back a beat before it lands. Then our take as the last word. Read it aloud in your head: if a line trips, sounds written rather than said, or could be cut without anyone noticing, rewrite it.

Only what is in the post, with its exact names, numbers and dates. No new claims, no questions, no calls to action, no emojis, no hashtags.

POST
Kicker: ${p.kicker}
Headline: ${p.headline}
Story: ${p.body.join(" ")}
${(p.points ?? []).map((x) => `Fact: ${x.title}. ${x.text}`).join("\n")}
Our take: ${p.take || "(none)"}`;
  const postText = [p.headline, ...p.body, ...(p.points ?? []).map((x) => `${x.title}. ${x.text}`), p.take ?? ""].join(" ");
  let r = await askClaude(ReelSchema, VOICE, prompt, "medium");
  let problems = r ? reelProblems(r, p.headline, postText) : [];
  if (r && problems.length) {
    r = await askClaude(ReelSchema, VOICE, `${prompt}\n\nYour last script broke these limits, fix them and change nothing else:\n- ${problems.join("\n- ")}\n\nLAST SCRIPT\n${JSON.stringify(r)}`, "low");
    // The facts and the limits are not negotiable; a line that is still a little choppy is better than no script.
    problems = r ? reelProblems(r, p.headline, postText, false) : [];
  }
  if (!r || problems.length) return null;
  r = await byEar(r, p.headline, postText);
  let quoted = false;
  const facts = r.facts.map((f) => {
    const quote = quoted ? undefined : quoteOf(f, postText);
    quoted ||= Boolean(quote);
    const tag = f.tag.trim().toUpperCase();
    return { key: f.key.trim(), line: f.line.trim(), ...(tag && tag.length <= 14 ? { tag } : {}), ...(quote ? { quote } : {}) };
  });
  return { hook: r.hook.map((l) => l.trim()), facts, take: r.take.trim() || undefined, say: { hook: r.say.hook.trim(), facts: r.say.facts.map((f) => f.trim()), take: r.take.trim() ? r.say.take.trim() || r.take.trim() : undefined, end: REEL_SIGN_OFF } };
}

/* ---------- The week in a minute: the round-up reel ---------- */
const RoundupSchema = z.object({
  order: z.array(z.number().int()).describe("the numbers of the stories you chose, in the order they are told: the one everyone talked about first, Portugal high, no two in a row about the same thing"),
  stories: z.array(z.object({
    n: z.number().int().describe("the story's number in the list"),
    key: z.string().describe("the story as one stamp, 10 characters at most: its name, place or number (SOLOMUN, PORTO, 20 HOURS)"),
    line: z.string().describe("the news in one plain sentence, 11 words at most"),
    say: z.string().describe("the same news as one spoken line, 15 words at most, for the ear: who, what, and the one detail that made people talk. One breath: no lists, no second clause that starts another story. Numbers as people say them, no symbols, no empty hype words (epic, insane, legendary, iconic), one exclamation mark at most in the whole bulletin. Told, not read: the way you would pass it on to a friend. No two stories open the same way: one starts on the place, one on the number, one on what happened, one on the name"),
  })).min(3).max(5),
  open: z.string().describe("the first line, 12 words at most: says this is the week in club culture and teases the most striking thing that happened in it, by name. Different every week"),
});
export type Roundup = z.infer<typeof RoundupSchema>;

export async function writeRoundup(stories: { headline: string; standfirst: string; beat?: string; heat?: number; reach?: number }[], week: string): Promise<Roundup | null> {
  if (!hasClaude) return null;
  const list = stories.map((s, i) => `${i + 1}. [${s.beat === "pt" ? "Portugal" : "abroad"}, heat ${s.heat ?? "?"}${s.reach ? `, reached ${s.reach} people` : ""}] ${s.headline}\n   ${s.standfirst}`).join("\n");
  const prompt = `Write this week's HARDMAG round-up Reel: "the week in club culture", 40 to 45 seconds, narrated, fast: a headline bulletin, not five little articles. Every line must stand on its own and sound told, not read: a keen, warm storyteller passing on the five things you have to know, the detail that made people talk up front. These are the stories we published in the week of ${week}. Choose the 5 that mattered most (fewer only if the week was thin): what people talked about and passed on, what changes something for the dancefloor in Portugal. Never two versions of the same story. Use only what each story says here: its names, numbers and dates, nothing added.

${list}`;
  const check = (r: Roundup, style = true) => {
    const out: string[] = [];
    for (const s of r.stories) {
      if (s.n < 1 || s.n > stories.length) out.push(`story number ${s.n} is not in the list`);
      if (s.key.length > 12) out.push(`key "${s.key}" is longer than 10 characters`);
      if (words(s.line) > 13) out.push(`line "${s.line}" is longer than 11 words`);
      if (words(s.say) > 17) out.push(`say "${s.say}" is longer than 15 words`);
    }
    if (new Set(r.stories.map((s) => s.n)).size !== r.stories.length) out.push("a story is used twice");
    if (words(r.open) > 15) out.push("open is longer than 12 words");
    if (style) out.push(...choppy([r.open, ...r.stories.map((s) => s.say)]));
    return out;
  };
  let r = await askClaude(RoundupSchema, VOICE, prompt, "medium");
  let problems = r ? check(r) : [];
  if (r && problems.length) {
    r = await askClaude(RoundupSchema, VOICE, `${prompt}\n\nYour last script broke these limits, fix them and change nothing else:\n- ${problems.join("\n- ")}\n\nLAST SCRIPT\n${JSON.stringify(r)}`, "low");
    problems = r ? check(r, false) : [];
  }
  return r && !problems.length ? r : null;
}

/** Structured Claude call with the HARDMAG editor voice, for special formats (agenda, polls). */
export function askClaudeJson<T extends z.ZodType>(schema: T, prompt: string, web = false): Promise<z.infer<T> | null> {
  if (!hasClaude) return Promise.resolve(null);
  return askClaude(schema, VOICE, prompt, "medium", web);
}

/* ---------- Original content: "Did you know?" ---------- */

export async function writeCuriosity(artist: { name: string; handle: string; lane: string }, material: string, told: string[] = []): Promise<WrittenPost | null> {
  if (!hasClaude) return null;
  return askClaude(PostSchema, VOICE, `Write an original ${BRAND.name} "Did you know?" carousel about ${artist.name} (${artist.lane}, Instagram @${artist.handle}).
Goal: 3 genuinely surprising, little-known facts about ${artist.name} that make fans say "no way" and share it, told with HARDMAG's personality (a raver friend telling you the story at the bar).

Material (Wikipedia and recent coverage; the ONLY facts you may use):
${material || "(none)"}

Rules: every fact must be stated in the material above: names, years, places, numbers exactly as written. No guesses, no well-known clichés ("they're a famous DJ"), no invented quotes. If the material doesn't have 3 surprising facts, set skip=true.${toldLine(told)}
Format: kicker DID YOU KNOW. Headline: the most surprising fact as a statement (put the artist's name in highlight); never "3 things you didn't know about...". Body (slide 2): body[0] is who they are in one sentence, then one short paragraph that sets up the facts without giving them away. Points: exactly 3, one fact each, the title is the fact in 2-4 words, the text tells it in 1-2 sentences. The caption opens with the best fact and does not list all three. "people" must include ${artist.name}.`, "medium");
}
