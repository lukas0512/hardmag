// Pulls RSS feeds, resolves a lead image and the article text for each story.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import Parser from "rss-parser";
import { imageSize } from "image-size";
import { SOURCES, type Source } from "./sources.ts";
import { CONFIG, PATHS } from "./config.ts";

export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

export type Story = {
  id: string;
  source: string;
  weight: number;
  title: string;
  url: string;
  summary: string;
  published: Date;
  feedImage?: string;
  beat?: "club" | "pt" | "tech";
  ig?: string;
};

type Item = Parser.Item & {
  mediaContent?: { $?: { url?: string } } | { $?: { url?: string } }[];
  mediaThumbnail?: { $?: { url?: string } };
  "content:encoded"?: string;
};

const parser: Parser<object, Item> = new Parser({
  timeout: 20000,
  headers: { "User-Agent": UA },
  customFields: {
    item: [
      ["media:content", "mediaContent", { keepArray: false }],
      ["media:thumbnail", "mediaThumbnail"],
      ["content:encoded", "content:encoded"],
    ],
  },
});

const strip = (html = "") =>
  decodeEntities(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

function decodeEntities(s: string) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&ndash;/g, "–")
    .replace(/&mdash;/g, "—")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function feedImage(it: Item): string | undefined {
  const mc = Array.isArray(it.mediaContent) ? it.mediaContent[0] : it.mediaContent;
  return (
    mc?.$?.url ||
    it.mediaThumbnail?.$?.url ||
    (it.enclosure?.type?.startsWith("image") ? it.enclosure.url : undefined) ||
    (it["content:encoded"] || it.content || "").match(/<img[^>]+src="([^"]+)"/i)?.[1]
  );
}

async function readFeed(src: Source, firstSeen: Record<string, string>): Promise<Story[]> {
  try {
    // A feed that answers with an error, or with a "wait a moment" page instead of XML, gets a second chance.
    const feed = await parser.parseURL(src.feed).catch(async () => {
      await new Promise((r) => setTimeout(r, 4000));
      return parser.parseURL(src.feed);
    });
    // Undated feeds list newest first: only trust the top of the list.
    const items = src.noDate ? feed.items.slice(0, 12) : feed.items;
    return items.flatMap((it) => {
      if (!it.link || !it.title) return [];
      if (src.match && !src.match.test(`${it.title} ${it.contentSnippet ?? ""}`)) return [];
      const id = crypto.createHash("sha1").update(it.link).digest("hex").slice(0, 12);
      const raw = it.isoDate || it.pubDate;
      const published = raw && !isNaN(Date.parse(raw)) ? new Date(raw) : new Date(firstSeen[id] ?? Date.now());
      return [
        {
          id,
          source: src.name,
          weight: src.weight,
          title: decodeEntities(it.title.trim()),
          url: it.link,
          summary: strip(it.contentSnippet || it.content || it["content:encoded"] || "").slice(0, 500),
          published,
          feedImage: feedImage(it),
          beat: src.beat ?? "club",
          ig: src.ig,
        },
      ];
    });
  } catch (e) {
    console.warn(`[feed] ${src.name} failed: ${(e as Error).message}`);
    return [];
  }
}

export async function fetchStories(firstSeen: Record<string, string> = {}): Promise<Story[]> {
  const all = (await Promise.all(SOURCES.map((s) => readFeed(s, firstSeen)))).flat();
  const cutoff = Date.now() - CONFIG.maxAgeHours * 36e5;
  return all.filter((s) => s.published.getTime() >= cutoff).sort((a, b) => +b.published - +a.published);
}

/* ---------- Article page: text + og:image ---------- */

// alt: the alt text and caption the publisher gave the photo. linked: it sits inside a link to another page
// (a related story's thumbnail, a promo), so it is not a photo of this story. pos: where it sits in the article, 0-1.
export type ArticleImage = { url: string; alt: string; linked: boolean; pos: number };
// declared: the image the source names as this article's own, most trustworthy first (JSON-LD primary
// image, then og:image / twitter:image). ogImage is the first of them, kept for older callers.
export type Article = { text: string; ogImage?: string; declared?: string[]; images?: ArticleImage[] };

// The article's own image from the page's JSON-LD: the WebPage's primaryImageOfPage, else the image of
// the NewsArticle / Article node. Never an author's avatar or the publisher's logo.
function ldImages(html: string): string[] {
  const out: string[] = [];
  const urlOf = (v: any, byId: Map<string, any>): string | undefined => {
    if (!v) return;
    if (typeof v === "string") return /^https?:\/\//.test(v) ? v : undefined;
    if (Array.isArray(v)) return urlOf(v[0], byId);
    return v.url || v.contentUrl || urlOf(byId.get(v["@id"]), new Map());
  };
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(m[1]);
      const nodes: any[] = Array.isArray(j) ? j : j["@graph"] ?? [j];
      const byId = new Map(nodes.filter((n) => n?.["@id"]).map((n) => [n["@id"], n]));
      const is = (n: any, re: RegExp) => [n?.["@type"]].flat().some((t) => re.test(String(t)));
      for (const n of nodes.filter((n) => is(n, /WebPage/))) { const u = urlOf(n.primaryImageOfPage, byId); if (u) out.push(u); }
      for (const n of nodes.filter((n) => is(n, /Article|BlogPosting|Report/))) { const u = urlOf(n.image, byId) ?? urlOf(n.thumbnailUrl, byId); if (u) out.push(u); }
    } catch {}
  }
  return out;
}

export async function fetchArticle(url: string): Promise<Article> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(20000) });
    if (!res.ok) {
      console.warn(`  [article] ${res.status} from ${new URL(url).host}: using the feed summary`);
      return { text: "" };
    }
    const html = await res.text();
    const meta = (prop: string) =>
      html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)`, "i"))?.[1] ||
      html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, "i"))?.[1];
    const body = html.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? html;
    const paras = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((m) => strip(m[1]))
      .filter((t) => t.length > 60);
    // Photos inside the article body: often the clean, full-size original of a branded og:image social card.
    const inArticle = body !== html; // whole-page images are mostly ads and related-story thumbnails
    const images: ArticleImage[] = !inArticle ? [] : [...body.matchAll(/<img\b[^>]*>/gi)].map((m) => {
      const tag = m[0], at = m.index ?? 0;
      const attr = (n: string) => tag.match(new RegExp(`\\s${n}=["']([^"']+)`, "i"))?.[1];
      const set = attr("srcset") || attr("data-srcset");
      const best = set?.split(",").map((x) => x.trim().split(/\s+/)).sort((a, b) => parseInt(b[1] ?? "0") - parseInt(a[1] ?? "0"))[0]?.[0];
      // Inside a link? A link to the image file itself (a lightbox) is the story's own photo; a link to
      // another page is a related story or a promo, and its thumbnail shows somebody else's news.
      const before = body.slice(0, at);
      const open = before.lastIndexOf("<a "), close = before.lastIndexOf("</a>");
      const href = open > close ? before.slice(open).match(/\shref=["']([^"']+)/i)?.[1] ?? "" : "";
      const linked = open > close && !/\.(jpe?g|png|webp|avif)(\?|$)/i.test(href) && href.replace(/[#?].*$/, "").replace(/\/$/, "") !== url.replace(/[#?].*$/, "").replace(/\/$/, "");
      const caption = body.slice(at, at + 900).match(/^[\s\S]{0,400}?<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i)?.[1] ?? "";
      return { url: decodeEntities(best || attr("data-src") || attr("src") || ""), alt: `${decodeEntities(attr("alt") ?? "")} ${strip(caption)}`.trim().slice(0, 200), linked, pos: at / Math.max(1, body.length) };
    }).filter((i) => /^https?:\/\//.test(i.url) && !/logo|avatar|icon|sprite|placeholder|gravatar|sidebar|banner|\.svg|\.gif/i.test(i.url));
    const seen = new Set<string>();
    const declared = [...ldImages(html), meta("og:image"), meta("twitter:image")].filter((u): u is string => Boolean(u)).map((u) => decodeEntities(u)).filter((u) => !/gravatar|logo|avatar/i.test(u));
    return { text: paras.join("\n").slice(0, 7000), ogImage: declared[0], declared: [...new Set(declared)], images: images.filter((i) => !seen.has(i.url) && seen.add(i.url)).slice(0, 12) };
  } catch (e) {
    console.warn(`  [article] fetch failed: ${(e as Error).message}`);
    return { text: "" };
  }
}

/* ---------- Image download ---------- */

// min: the smallest photo taken (a guide reel shows artists' Shotgun portraits, which are 500 px square, in cards).
export async function downloadImage(url: string, name: string, min = { w: 600, h: 400 }): Promise<string | undefined> {
  try {
    // Wikimedia blocks browser-like agents from servers; it wants a bot name with a contact.
    const ua = /wikimedia\.org|wikipedia\.org/.test(new URL(url).host) ? "HARDMAG-bot/1.0 (https://hardmag.pt; music news)" : UA;
    const res = await fetch(url, { headers: { "User-Agent": ua, Accept: "image/*" }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) {
      console.warn(`  [img] ${res.status} from ${new URL(url).host}`);
      return;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const { width = 0, height = 0, type } = imageSize(buf);
    if (width < min.w || height < min.h) {
      console.warn(`[img] too small (${width}x${height}) — typographic cover instead`);
      return;
    }
    const dir = path.join(PATHS.tmp, "img");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${name}.${type ?? "jpg"}`);
    fs.writeFileSync(file, buf);
    return file;
  } catch (e) {
    console.warn(`  [img] download failed: ${(e as Error).message}`);
    return;
  }
}

/* ---------- Full-size variants of a photo URL (which photo to use is decided in cover.ts) ---------- */

// Full-size variants of a resized image URL (WordPress "-1200x630" suffixes, wp.com/Jetpack resize params).
export function upgradeUrl(url: string): string[] {
  const out: string[] = [];
  const wp = url.replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp)(?:$|\?))/i, "");
  if (wp !== url) out.push(wp);
  try {
    const u = new URL(url);
    if (/(^|\.)wp\.com$/.test(u.hostname) || u.searchParams.has("resize") || u.searchParams.has("fit")) {
      for (const k of ["resize", "fit", "w", "h", "crop"]) u.searchParams.delete(k);
      if (u.toString() !== url) out.push(u.toString());
    }
  } catch {}
  return [...out, url];
}
