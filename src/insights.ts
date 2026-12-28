// Studies how our posts perform and feeds the lessons back to the editor.
// - collectInsights(): likes and comments of everything we published in the last month, reels included (plus
//   views, reach, saves and shares when the token has the insights permission), in state/performance.json.
// - learnings(): a short brief for the editor: what has travelled lately, and what hasn't.
// - writeReport(): reports/desempenho.md, a readable report in Portuguese for the team.
import fs from "node:fs";
import path from "node:path";
import { CONFIG, ROOT } from "./config.ts";
import { loadArticles, type Article } from "./articles.ts";
import { loadState } from "./state.ts";

type Perf = { likes: number; comments: number; views?: number; reach?: number; saves?: number; shares?: number; updated: string };
const FILE = path.join(ROOT, "state", "performance.json");
const REPORT = path.join(ROOT, "reports", "desempenho.md");
const DAYS = 30; // how far back we measure, and learn from: what worked with last season's feed says little about today's

const load = (): Record<string, Perf> => (fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {});
const base = () => `https://${CONFIG.igApiHost}/${CONFIG.igApiVersion}`;
const tok = () => `access_token=${encodeURIComponent(CONFIG.igToken)}`;

// What kind of post it was, from the id it was queued with (run.ts, reel-slot.ts).
type Format = "Reel" | "Weekly reel" | "Artist" | "Did you know" | "Poll" | "Guide" | "News";
function formatOf(id: string, slug = ""): Format {
  if (id.startsWith("reel-")) return "Reel";
  if (/the-week-in-club-culture$/.test(slug)) return "Weekly reel";
  if (id.startsWith("spot-")) return "Artist";
  if (id.startsWith("dyk-")) return "Did you know";
  if (id.startsWith("poll-")) return "Poll";
  if (/^(week|agenda|tonight|city)-/.test(id)) return "Guide";
  return "News";
}

type Out = { mediaId: string; at: string; headline: string; format: Format; a?: Article };
/** Everything we published in the last month, once each: posts, guides, polls and reels (daily stories expire: left out). */
function published(): Out[] {
  const bySlug = new Map(loadArticles().map((a) => [a.slug, a]));
  const out = new Map<string, Out>();
  for (const p of loadState().posted) {
    if (!p.igMediaId || p.id?.startsWith("today-") || Date.now() - Date.parse(p.at) > DAYS * 864e5) continue;
    out.set(p.igMediaId, { mediaId: p.igMediaId, at: p.at, headline: p.headline, format: formatOf(p.id ?? "", p.slug ?? ""), a: bySlug.get(p.slug ?? "") });
  }
  return [...out.values()];
}

export async function collectInsights(): Promise<number> {
  if (!CONFIG.igToken || !CONFIG.igUserId) return 0;
  const perf = load();
  let n = 0, allowed = true;
  for (const o of published()) {
    // A post older than four days hardly moves: once a day is enough for it.
    const p0 = perf[o.mediaId];
    if (p0 && Date.now() - Date.parse(o.at) > 4 * 864e5 && Date.now() - Date.parse(p0.updated) < 20 * 36e5) continue;
    try {
      const m = (await (await fetch(`${base()}/${o.mediaId}?fields=like_count,comments_count&${tok()}`)).json()) as Record<string, any>;
      if (m.error) continue;
      const p: Perf = { ...p0, likes: m.like_count ?? 0, comments: m.comments_count ?? 0, updated: new Date().toISOString() };
      if (allowed) {
        const ins = (await (await fetch(`${base()}/${o.mediaId}/insights?metric=views,reach,saved,shares&${tok()}`)).json()) as Record<string, any>;
        // 10 and 200: the token may not read insights. Said once, and not asked again for the other posts.
        if (ins.error && [10, 200].includes(ins.error.code)) {
          allowed = false;
          console.warn(`  insights: this token can't read views, reach, saves and shares (${String(ins.error.message).slice(0, 140)}). A new token with the insights permission fixes it: npm run ig-setup`);
        } else if (ins.error) console.warn(`  insights of ${o.mediaId}: ${String(ins.error.message).slice(0, 120)}`);
        for (const d of ins.data ?? []) {
          const v = d.values?.[0]?.value ?? d.total_value?.value;
          if (d.name === "views") p.views = v;
          if (d.name === "reach") p.reach = v;
          if (d.name === "saved") p.saves = v;
          if (d.name === "shares") p.shares = v;
        }
      }
      perf[o.mediaId] = p;
      n++;
    } catch {}
  }
  fs.writeFileSync(FILE, JSON.stringify(perf, null, 2) + "\n");
  return n;
}

// Engagement score: comments and shares/saves weigh more than likes (they drive reach).
const score = (p: Perf) => p.likes + 3 * p.comments + 4 * (p.saves ?? 0) + 5 * (p.shares ?? 0);

type Row = Out & { p: Perf; s: number; hour: number };
function rows(): Row[] {
  const perf = load();
  return published()
    .filter((o) => perf[o.mediaId] && Date.now() - Date.parse(o.at) > 12 * 36e5)
    .map((o) => ({ ...o, p: perf[o.mediaId], s: score(perf[o.mediaId]), hour: new Date(o.at).getUTCHours() }));
}

const median = (v: number[]) => { const x = [...v].sort((a, b) => a - b), m = x.length >> 1; return x.length ? (x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2) : 0; };
// By group: the typical post (median) and how many got any reaction at all. Not the average: three posts out of
// 160 held most of our likes, and averages told the editor to copy whatever group those three happened to be in.
type Group = { k: string; n: number; typical: number; alive: number; views?: number };
function groups(rs: Row[], key: (r: Row) => string | undefined): Group[] {
  const g = new Map<string, Row[]>();
  for (const r of rs) { const k = key(r); if (k) g.set(k, [...(g.get(k) ?? []), r]); }
  return [...g.entries()]
    .map(([k, v]) => { const seen = v.map((r) => r.p.views).filter((x) => x !== undefined); return { k, n: v.length, typical: median(v.map((r) => r.s)), alive: v.filter((r) => r.s > 0).length / v.length, views: seen.length ? median(seen) : undefined }; })
    .sort((x, y) => (y.views ?? 0) - (x.views ?? 0) || y.typical - x.typical || y.alive - x.alive);
}
// Best first: by views where we have them, reactions otherwise.
const best = (rs: Row[]) => [...rs].sort((x, y) => (y.p.views ?? 0) - (x.p.views ?? 0) || y.s - x.s);

const beatName = (b?: string) => (b === "pt" ? "Lisbon/Portugal" : b === "tech" ? "AI/tech" : "club/hard techno");
const pct = (x: number) => `${Math.round(100 * x)}%`;

export function learnings(): string {
  const rs = rows();
  if (rs.length < 12) return "";
  const news = rs.filter((r) => r.format === "News" || r.format === "Reel");
  const line = (r: Row) => `"${r.headline}" (${r.format.toLowerCase()}: ${[r.p.views !== undefined ? `${r.p.views} views` : "", `${r.p.likes} likes`, `${r.p.comments} comments`, r.p.shares ? `${r.p.shares} shares` : ""].filter(Boolean).join(", ")})`;
  const top = best(news).filter((r) => r.s >= 3 || (r.p.views ?? 0) >= 100).slice(0, 6).map(line).join("; ");
  const kick = groups(news, (r) => r.a?.kicker).filter((g) => g.n >= 4).map((g) => `${g.k} ${pct(g.alive)} of ${g.n}`).slice(0, 6).join(", ");
  return [`Last ${DAYS} days, ${rs.length} posts.`, top ? `The stories that travelled: ${top}.` : "", kick ? `Share of posts that got any reaction, by kind of story: ${kick}.` : ""].filter(Boolean).join(" ");
}

export function writeReport() {
  const rs = rows();
  const sorted = best(rs);
  const fmt = (r: Row) =>
    `| ${r.headline.replace(/\|/g, "/")} | ${r.format} | ${r.p.views ?? "–"} | ${r.p.likes} | ${r.p.comments} | ${r.p.saves ?? "–"} | ${r.p.shares ?? "–"} | ${r.p.reach ?? "–"} |`;
  const table = (list: Row[]) => `| Post | Formato | Visualizações | Curtidas | Coment. | Salvos | Compart. | Alcance |\n|---|---|---|---|---|---|---|---|\n${list.map(fmt).join("\n")}`;
  const list = (gs: Group[]) => gs.map((g) => `- **${g.k}**: ${g.views !== undefined ? `${Math.round(g.views)} visualizações no post típico, ` : ""}${pct(g.alive)} com alguma reação (${g.n} posts)`).join("\n") || "- ainda sem dados";
  const md = `# HARDMAG: desempenho dos posts

Atualizado em ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · últimos ${DAYS} dias · ${rs.length} posts e reels (com mais de 12h no ar).
"Post típico" é a mediana: metade ficou acima, metade abaixo. Assim um post que estourou não disfarça os outros.${rs.some((r) => r.p.views !== undefined || r.p.reach !== undefined) ? "" : "\n\n> Visualizações, alcance, salvos e compartilhamentos aparecem quando o token do Instagram tiver a permissão de insights (`npm run ig-setup`)."}

## Por formato
${list(groups(rs, (r) => r.format))}

## Por tema
${list(groups(rs, (r) => r.a && beatName(r.a.beat)))}

## Por editoria
${list(groups(rs, (r) => r.a?.kicker))}

## Por horário (UTC)
${list(groups(rs, (r) => `${String(r.hour).padStart(2, "0")}h`))}

## Os que foram mais longe
${table(sorted.slice(0, 10))}

## O que o editor está usando agora
${learnings() || "Ainda poucos dados (precisa de 12+ posts com 12h no ar)."}
`;
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, md);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(`insights: ${await collectInsights()} post(s) updated`);
  writeReport();
  console.log(`report → ${path.relative(process.cwd(), REPORT)}`);
}
