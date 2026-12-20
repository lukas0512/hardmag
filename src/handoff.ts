// Hand-off: a post the editor chose to publish from the phone (📲 on its Telegram preview), to add music
// from Instagram's own library. The API can't pick library music and copyrighted audio baked into our
// video gets muted, so this is the only way a post gets trending audio.
// It is opt-in per post. It used to be automatic for whole kinds of post, which held every one of them
// back for hours waiting for a phone that (in practice) never posted them.
// When asked: the files, the caption on its own (to copy) and 3 matching music suggestions go to the
// chat. The post is done when it shows up on our Instagram (same caption opening); if it hasn't by
// MANUAL_WAIT_H after its time, it goes out automatically, without music.
import { z } from "zod";
import { CONFIG } from "./config.ts";
import { askClaudeJson } from "./write.ts";
import type { QueueItem } from "./queue.ts";

export const MANUAL_WAIT_H = Number(process.env.MANUAL_WAIT_H || 1);
/** Until when a post taken to the phone is left alone: its time (or the moment it was taken, if later) plus the wait. */
export const manualDeadline = (i: QueueItem) => Math.max(Date.parse(i.at), Date.parse(i.manualSentAt ?? i.at)) + MANUAL_WAIT_H * 36e5;

/* ---------- music suggestions ---------- */

const MusicSchema = z.object({
  tracks: z
    .array(z.object({ artist: z.string(), title: z.string(), why: z.string().describe("max 8 words, in Portuguese (Portugal)") }))
    .describe("exactly 3, best first"),
});
export type Suggestion = z.infer<typeof MusicSchema>["tracks"][number];

export async function suggestMusic(i: QueueItem): Promise<Suggestion[]> {
  const people = [...new Set([...(i.slideHandles?.flat() ?? []), ...i.handles])].slice(0, 20).join(", ");
  const out = await askClaudeJson(
    MusicSchema,
    `Pick the music for this HARDMAG Instagram post. The person posting will search Instagram's music library in the app and pick one of your 3 tracks, so they must be real, released tracks that are on Instagram/Spotify, and that are being used or played a lot right now (late ${new Date().getUTCFullYear()}).
The track must fit THIS post: first choice a recent track by the artist the post is about (a guide: the headliner on the cover / of the first pick), then a track that is big right now in our scene: fast groove, hard groove, bouncy / hard house, hard techno (or house for a house post). Search the web before answering: Beatport top 100 in those genres, tracks in recent Boiler Room / HÖR sets, what the artists in the post are playing and releasing in the last 2-3 months. Only tracks released in the last 12 months unless the post is about an older record. Match the mood: a sad or serious story gets something darker and slower, a party guide gets a peak-time track. Never pop, never EDM, never old classics everyone has heard, never generic stock music. Every track must exist exactly as written (artist and title as on Spotify).

Post: ${i.headline}
Kind: ${i.kind}
${i.article.standfirst}
Accounts in it: ${people || "-"}
Caption opening: ${i.caption.slice(0, 600)}`,
    true,
  ).catch(() => null);
  const tracks = out?.tracks.slice(0, 3) ?? [];
  // The post is about a record: that record comes first, whatever else fits.
  if (i.release) return [{ artist: i.release.artist, title: i.release.title, why: "é o lançamento da notícia" }, ...tracks.filter((t) => t.title.toLowerCase() !== i.release!.title.toLowerCase())].slice(0, 3);
  return tracks;
}

/* ---------- delivery ---------- */

const hhmm = (iso: string | number) => new Date(iso).toLocaleTimeString("pt-PT", { timeZone: "Europe/Lisbon", hour: "2-digit", minute: "2-digit" });

export async function telegram(method: string, payload: Record<string, unknown>) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const j = (await res.json()) as { ok: boolean; description?: string; result?: any };
  if (!j.ok) throw new Error(`telegram ${method}: ${j.description}`);
  return j.result;
}

/** Sends up to 10 files as one Telegram album, uploading them (Telegram can't always fetch CDN links). */
export async function sendAlbum(items: { type: "video" | "photo"; url: string }[], caption?: string) {
  const form = new FormData();
  form.set("chat_id", String(process.env.TELEGRAM_CHAT_ID));
  if (items.length === 1) {
    // An album needs two files or more: one file (a reel, a single-image post) goes as itself.
    const [it] = items;
    const r = await fetch(it.url);
    if (!r.ok) throw new Error(`download ${it.url}: ${r.status}`);
    form.set(it.type, new Blob([await r.arrayBuffer()], { type: it.type === "video" ? "video/mp4" : "image/jpeg" }), it.type === "video" ? "f0.mp4" : "f0.jpg");
    if (caption) form.set("caption", caption.slice(0, 1024));
    if (it.type === "video") form.set("supports_streaming", "true");
    const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${it.type === "video" ? "sendVideo" : "sendPhoto"}`, { method: "POST", body: form });
    const j = (await res.json()) as { ok: boolean; description?: string };
    if (!j.ok) throw new Error(`telegram send ${it.type}: ${j.description}`);
    return;
  }
  const media = [];
  for (const [n, it] of items.slice(0, 10).entries()) {
    const r = await fetch(it.url);
    if (!r.ok) throw new Error(`download ${it.url}: ${r.status}`);
    const name = `f${n}.${it.type === "video" ? "mp4" : "jpg"}`;
    form.set(name, new Blob([await r.arrayBuffer()], { type: it.type === "video" ? "video/mp4" : "image/jpeg" }), name);
    media.push({ type: it.type, media: `attach://${name}`, ...(it.type === "video" ? { supports_streaming: true } : {}), ...(n === 0 && caption ? { caption: caption.slice(0, 1024) } : {}) });
  }
  form.set("media", JSON.stringify(media));
  const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMediaGroup`, { method: "POST", body: form });
  const j = (await res.json()) as { ok: boolean; description?: string };
  if (!j.ok) throw new Error(`telegram sendMediaGroup: ${j.description}`);
}

/** Sends the post to the chat ready to publish by hand: files, music, and the caption alone (tap to copy). */
export async function sendHandoff(i: QueueItem, test = false): Promise<{ telegram: boolean; music: Suggestion[] }> {
  const chat_id = process.env.TELEGRAM_CHAT_ID;
  if (!process.env.TELEGRAM_BOT_TOKEN || !chat_id) return { telegram: false, music: [] };
  const music = await suggestMusic(i).catch(() => []);
  const items = [...(i.videoUrl ? [{ type: "video" as const, url: i.videoUrl }] : []), ...i.urls.slice(i.videoUrl ? 1 : 0).map((url) => ({ type: "photo" as const, url }))];
  try {
    await sendAlbum(items, "Guarda estes ficheiros, por esta ordem");
  } catch (e) {
    console.warn(`  telegram album failed (${(e as Error).message})`);
  }
  await telegram("sendMessage", {
    chat_id,
    disable_web_page_preview: true,
    text: `${test ? "🧪 TESTE (não publicar)\n\n" : ""}📲 ${i.headline}\n\n🎵 Música (procura no Instagram):\n${music.map((m, n) => `${n + 1}. ${m.artist} – ${m.title} (${m.why})`).join("\n") || "escolhe um techno/house em alta que combine"}\n\nA legenda vai na mensagem seguinte: toca nela para copiar. Dou conta sozinho quando o post aparecer no Instagram e publico os stories a seguir. Se até às ${hhmm(test ? Date.now() + MANUAL_WAIT_H * 36e5 : manualDeadline({ ...i, manualSentAt: new Date().toISOString() }))} não aparecer, publico eu sem música.`,
  });
  await telegram("sendMessage", { chat_id, text: i.caption.slice(0, 4096), entities: [{ type: "pre", offset: 0, length: i.caption.slice(0, 4096).length }] }); // JS counts UTF-16 units, like Telegram
  return { telegram: true, music };
}

/* ---------- was it posted? ---------- */

const norm = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 60).toLowerCase();

/** Our Instagram media published after `since` whose caption starts like this post's. */
export async function findManualPost(i: QueueItem, since: string): Promise<string | undefined> {
  if (!CONFIG.igToken) return;
  const res = await fetch(`https://${CONFIG.igApiHost}/${CONFIG.igApiVersion}/${CONFIG.igUserId}/media?fields=id,caption,timestamp&limit=10&access_token=${encodeURIComponent(CONFIG.igToken)}`);
  const j = (await res.json()) as { data?: { id: string; caption?: string; timestamp: string }[] };
  const want = norm(i.caption);
  return j.data?.find((m) => Date.parse(m.timestamp) >= Date.parse(since) - 6e4 && norm(m.caption ?? "") === want)?.id;
}

// Manual test: node src/handoff.ts --test <queue key> (sends a [TESTE] hand-off for that post, changes nothing).
if (process.argv[1]?.endsWith("handoff.ts") && process.argv.includes("--test")) {
  const { loadQueue } = await import("./queue.ts");
  const key = process.argv[process.argv.indexOf("--test") + 1];
  const q = loadQueue();
  const item = q.filter((i) => !key || i.key === key).filter((i) => i.status !== "failed").pop();
  if (!item) throw new Error(`no queue item ${key}`);
  const r = await sendHandoff(item, true);
  console.log(`test hand-off for ${item.key}: telegram ${r.telegram ? "sent" : "not set up"}`);
  console.log(r.music.map((m) => `  🎵 ${m.artist} – ${m.title} (${m.why})`).join("\n"));
}
