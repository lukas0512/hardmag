// Editorial brain: picks the stories worth posting and writes them in HARDMAG's voice.
// Claude runs through the Claude Code CLI (`claude -p`), billed to your Claude subscription:
// locally it uses your logged-in Claude Code, on GitHub Actions the CLAUDE_CODE_OAUTH_TOKEN secret.
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { z } from "zod";
import { CONFIG, BRAND } from "./config.ts";
import type { Story } from "./fetch.ts";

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

export async function pickStories(cands: Story[], recentHeadlines: string[], n: number, focus = "", learnings = ""): Promise<Pick[]> {
  if (!hasClaude) {
    // Heuristic: source weight first, then freshness.
    return [...cands].sort((a, b) => Number(!!b.feedImage) - Number(!!a.feedImage) || b.weight - a.weight || +b.published - +a.published).slice(0, n).map((s) => ({ id: s.id, heat: 5 }));
  }
  const list = cands
    .map(
      (s) =>
        `id=${s.id} | ${s.source} [${s.beat ?? "club"}] | ${s.published.toISOString().slice(0, 16)} | ${s.feedImage ? "has photo" : "photo unknown"}\n  ${s.title}\n  ${s.summary.slice(0, 280)}`,
    )
    .join("\n");
  const out = await askClaude(PickSchema, VOICE, `Candidate stories:\n${list}\n\nAlready posted recently (do not repeat these stories, even from another outlet):\n${recentHeadlines.join("\n") || "(none)"}\n\n${focus ? `This slot's theme: ${focus}\nStrongly prefer stories that fit this theme; only fall back to the best story overall if nothing on-theme is worth posting.\n\n` : ""}${learnings ? `What has worked on our account so far (use it to choose angles and stories):\n${learnings}\n\n` : ""}Pick the ${n} best stories to post next, best first, and rate each one's heat. Prefer what will get people talking and sharing: Lisbon and Porto first (including big nights and lineups coming up), then the strongest house and techno stories (big names, landmark labels and clubs, records people will play), fast groove, bouncy and hard techno, controversies, stories several outlets are covering at once. Keep the sound varied: don't pick only techno or only house. Rate crossovers high: club music landing in mainstream culture (video games like GTA, film and TV, fashion, sport, huge brands) travels far beyond the scene, as long as our artists, labels or clubs are at the centre of it. Mix the beats: when there are worthy candidates, include Lisbon/Portugal, house and techno, not only one lane. Rate low (heat 1-3): plugin freebies and product deals, generic crime or court news that only happens to involve a club door, press-release festival recaps with no news in them, and stories older than a day that everyone already covered. If the same story appears from several outlets, pick it once (prefer the outlet with the most detail). Skip anything off-topic for our audience. Return fewer than ${n} if fewer are worth posting.`, "low");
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
  people: z.array(z.object({ name: z.string(), instagram: z.string().optional().describe("their Instagram handle only if you are sure") })).max(6).describe("every artist, DJ, label, club or festival in this story whose attention we want (as written in the story), most central first, so we can tag them"),
  caption: z.string().describe("Instagram caption, 60 words at most: a hook line (max 100 characters), a blank line, then 1-2 sentences that say what happened, naming who and what (the artist, club, label, record, date or place), plus the one detail that matters most. It is read without the slides, so someone who only reads the caption must know the news. Concrete, never a riddle or a teaser. No take here (it has its own field), no question, no call to action, no hashtags, no source line. Spell the main artist, label, club or festival exactly as in people (we turn those names into @tags)."),
  take: z.string().describe("HARDMAG's take: ONE sentence, max 22 words, plain opinion on what this means for the dancefloor in Portugal, no new facts, no label in front (we add 'Our take:'). An empty string only when an opinion would be out of place (a death, an accident, a court case)."),
  hashtags: z.array(z.string()).describe("4-6 specific lowercase hashtags without #, e.g. techno, berghain, housemusic"),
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

// Tags go inside the text: the first time a tagged name appears in the caption it becomes its @handle
// (that notifies them and reads like a news post). Tagged names the caption never mentions get their own line.
export function inlineMentions(text: string, tags: { name: string; username: string }[]): { text: string; rest: string[] } {
  const rest: string[] = [];
  for (const t of tags) {
    if (text.includes(`@${t.username}`)) continue;
    const esc = t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^\\p{L}\\p{N}@])${esc}(?![\\p{L}\\p{N}])`, "u");
    if (re.test(text)) text = text.replace(re, `$1@${t.username}`);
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

export async function writeSpotlight(artist: { name: string; handle: string; lane: string }, material: string): Promise<WrittenPost | null> {
  if (!hasClaude) return null;
  return askClaude(PostSchema, VOICE, `Write an original ${BRAND.name} "Artist Spotlight" carousel about ${artist.name} (${artist.lane}, Instagram @${artist.handle}).
Goal: a piece the artist and their fans will be proud to share, that also introduces them to new listeners. Warm, specific and scene-literate, never fan-girl hype.

Recent coverage of ${artist.name} from music outlets (may be empty):
${material || "(none in our feeds right now)"}

Rules for facts: use concrete facts (releases, labels, events, dates, numbers) only if they appear in the coverage above. Beyond that, you may describe only well-established, widely known things about the artist's sound, style and role in the scene that you are certain of. Never invent releases, gigs, collaborations, dates or quotes. If you do not know enough about this artist to write accurately, set skip=true.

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

const CRITIC = `You are the strict chief editor of ${BRAND.name}, an Instagram magazine for techno, house and club culture, focused on Portugal. You review drafts before they are published. You care about two things: it must be genuinely interesting to people in the scene, and every fact must be true to the source. Be demanding: most drafts should need at least one improvement, and boring stories should be rejected. Penalise thin, vague or generic writing: a draft must use the concrete specifics available in the source (names, dates, places, numbers, titles) and explain why it matters; ask for the missing specifics in your fixes. Penalise engagement bait (asking people to comment, tag, save, share or vote, closing questions, 👇): remove it in your fixes. Judge interest by the story, not by length: when the source is only a headline and summary, a short brief is right, as long as every claim is in the source (penalise invented context, not brevity). An Artist Spotlight is evergreen by design: it needs specifics from the material (releases, labels, clubs, moments), not a news peg.
House format, the same on every post. Send a draft back (verdict "rewrite") when it breaks it: headline max 8 words with an active verb; body[0] is the whole news in one sentence (max 24 words) and the body is 70 words at most; each point is one fact that is not in the headline or body (max 30 words); the caption is a hook line plus 1-2 sentences (60 words at most); the take is a separate single sentence of opinion (max 22 words) with no new facts. The caption is read alone, so it MUST name who and what happened: sharing that core fact with the slides is right, a vague or teasing caption that names nobody is a fault. What to cut: a detail told at length twice, the same number three times, a point that repeats the body, sentences that carry no fact, two sentences where one does. Your fixes make the draft shorter or sharper, never vaguer: never ask to remove the name or the main fact from the caption.
Scoring: interest is about the story itself, hook about the headline and the caption's first line, accuracy about the facts. Format faults (length, repetition) go in problems and fixes and make the verdict "rewrite", but they never lower interest or accuracy. When a draft is accurate, on format and as sharp as the material allows, say "publish": don't invent a rewrite.`;

export async function reviewPost(p: WrittenPost, material: string, origin: string): Promise<Review | null> {
  if (!hasClaude) return null;
  const draft = JSON.stringify({ kicker: p.kicker, headline: p.headline, body: p.body, points: p.points, caption: p.caption, take: p.take }, null, 1);
  return askClaude(ReviewSchema, CRITIC, `Origin: ${origin}\n\nSource material:\n${material || "(no source text: the draft must stay within widely known facts)"}\n\nDraft:\n${draft}\n\nScore it and decide.`, "medium");
}

export async function rewritePost(p: WrittenPost, material: string, origin: string, r: Review): Promise<WrittenPost | null> {
  if (!hasClaude) return null;
  return askClaude(PostSchema, VOICE, `Rewrite this ${BRAND.name} post following the chief editor's notes. Keep only facts supported by the source material, and keep every field within its length: when a note asks for more, cut something weaker to make room.\n\nOrigin: ${origin}\n\nSource material:\n${material || "(none)"}\n\nCurrent draft:\n${JSON.stringify(p)}\n\nChief editor's problems:\n- ${r.problems.join("\n- ")}\n\nFixes requested:\n${r.fixes}`, "medium");
}

/* ---------- Reel script ---------- */
// A reel is read at a glance, one idea per screen, so it gets its own words instead of the article's sentences.
const ReelSchema = z.object({
  hook: z.array(z.string()).min(2).max(4).describe("the headline cut into 2-4 stacked lines of one to three words (14 characters at most a line): the same words in the same order, the artist's, club's or label's name on a line of its own when it fits"),
  facts: z.array(z.object({
    key: z.string().describe("the fact as one stamp, 10 characters at most: a year, a number, a sum of money, a place or a name from the post (1999, £1,000, 3 DECKS, HAWAII). Never a sentence, never a generic word like NEWS or FACT"),
    line: z.string().describe("ONE plain sentence, 11 words at most, that makes the stamp make sense to someone who has not read the post"),
  })).min(2).max(3).describe("the 3 strongest facts of the post, in the order of the story; the first one pays off the headline"),
  take: z.string().describe("our take in 10 words at most: a statement, no question. An empty string when the post has no take"),
});
type ReelWords = z.infer<typeof ReelSchema>;

const reelProblems = (r: ReelWords, headline: string): string[] => {
  const flat = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const out: string[] = [];
  if (flat(r.hook.join(" ")) !== flat(headline)) out.push("hook: must be the headline's own words in the same order, only cut into lines");
  for (const l of r.hook) if (l.length > 16) out.push(`hook line "${l}" is longer than 14 characters`);
  for (const f of r.facts) {
    if (f.key.length > 12) out.push(`key "${f.key}" is longer than 10 characters`);
    if (words(f.line) > 13) out.push(`line "${f.line}" is longer than 11 words`);
  }
  if (words(r.take) > 12) out.push("take is longer than 10 words");
  return out;
};

export async function writeReel(p: { kicker: string; headline: string; body: string[]; points?: { title: string; text: string }[]; take?: string }): Promise<{ hook: string[]; facts: { key: string; line: string }[]; take?: string } | null> {
  if (!hasClaude) return null;
  const prompt = `Cut this HARDMAG post into the script of a 17-second Reel. It is read on a phone, one idea per screen, each screen up for two and a half seconds: every word has to earn its place.

- hook: the headline, cut into stacked lines.
- facts: three screens. Each is a stamp (a year, a number, a sum, a place, a name) and one short sentence that explains it. Tell them in the order of the story, so the three screens read as one.
- take: our take from the post, tightened.

Only what is in the post, with its exact names, numbers and dates. No new claims, no questions, no calls to action, no emojis, no hashtags.

POST
Kicker: ${p.kicker}
Headline: ${p.headline}
Story: ${p.body.join(" ")}
${(p.points ?? []).map((x) => `Fact: ${x.title}. ${x.text}`).join("\n")}
Our take: ${p.take || "(none)"}`;
  let r = await askClaude(ReelSchema, VOICE, prompt, "low");
  let problems = r ? reelProblems(r, p.headline) : [];
  if (r && problems.length) {
    r = await askClaude(ReelSchema, VOICE, `${prompt}\n\nYour last script broke these limits, fix them and change nothing else:\n- ${problems.join("\n- ")}\n\nLAST SCRIPT\n${JSON.stringify(r)}`, "low");
    problems = r ? reelProblems(r, p.headline) : [];
  }
  if (!r || problems.length) return null;
  return { hook: r.hook.map((l) => l.trim()), facts: r.facts.map((f) => ({ key: f.key.trim(), line: f.line.trim() })), take: r.take.trim() || undefined };
}

/** Structured Claude call with the HARDMAG editor voice, for special formats (agenda, polls). */
export function askClaudeJson<T extends z.ZodType>(schema: T, prompt: string, web = false): Promise<z.infer<T> | null> {
  if (!hasClaude) return Promise.resolve(null);
  return askClaude(schema, VOICE, prompt, "medium", web);
}

/* ---------- Original content: "Did you know?" ---------- */

export async function writeCuriosity(artist: { name: string; handle: string; lane: string }, material: string): Promise<WrittenPost | null> {
  if (!hasClaude) return null;
  return askClaude(PostSchema, VOICE, `Write an original ${BRAND.name} "Did you know?" carousel about ${artist.name} (${artist.lane}, Instagram @${artist.handle}).
Goal: 3 genuinely surprising, little-known facts about ${artist.name} that make fans say "no way" and share it, told with HARDMAG's personality (a raver friend telling you the story at the bar).

Material (Wikipedia and recent coverage; the ONLY facts you may use):
${material || "(none)"}

Rules: every fact must be stated in the material above: names, years, places, numbers exactly as written. No guesses, no well-known clichés ("they're a famous DJ"), no invented quotes. If the material doesn't have 3 surprising facts, set skip=true.
Format: kicker DID YOU KNOW. Headline: the most surprising fact as a statement (put the artist's name in highlight); never "3 things you didn't know about...". Body (slide 2): body[0] is who they are in one sentence, then one short paragraph that sets up the facts without giving them away. Points: exactly 3, one fact each, the title is the fact in 2-4 words, the text tells it in 1-2 sentences. The caption opens with the best fact and does not list all three. "people" must include ${artist.name}.`, "medium");
}
