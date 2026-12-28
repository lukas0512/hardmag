// Hosts rendered images publicly (GitHub raw) and publishes to Instagram.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { CONFIG } from "./config.ts";
import { markRefused } from "./identity.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------- Public hosting via a GitHub branch ---------- */

async function gh(method: string, url: string, body?: unknown) {
  const res = await fetch(`https://api.github.com${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${CONFIG.githubToken}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { status: res.status, json: json as Record<string, any> };
}

async function ensureMediaBranch() {
  const repo = CONFIG.mediaRepo;
  const b = await gh("GET", `/repos/${repo}/git/ref/heads/${CONFIG.mediaBranch}`);
  if (b.status === 200) return;
  const info = await gh("GET", `/repos/${repo}`);
  const def = await gh("GET", `/repos/${repo}/git/ref/heads/${info.json.default_branch}`);
  const r = await gh("POST", `/repos/${repo}/git/refs`, {
    ref: `refs/heads/${CONFIG.mediaBranch}`,
    sha: def.json.object.sha,
  });
  if (r.status >= 300) throw new Error(`could not create media branch: ${JSON.stringify(r.json)}`);
}

export async function hostImage(file: string): Promise<string> {
  if (!CONFIG.mediaRepo || !CONFIG.githubToken) throw new Error("MEDIA_REPO and GITHUB_TOKEN are required to host images");
  await ensureMediaBranch();
  const day = new Date().toISOString().slice(0, 10);
  const bytes = fs.readFileSync(file);
  const put = (rel: string) => gh("PUT", `/repos/${CONFIG.mediaRepo}/contents/${rel}`, { message: `media: ${path.basename(rel)}`, content: bytes.toString("base64"), branch: CONFIG.mediaBranch });
  // Every upload is a commit on the same branch: two at once and GitHub refuses one with 409. That, a 5xx or a
  // dropped connection is tried again (a guide's reel was lost to a single 409 on 24 December 2026).
  const upload = async (rel: string) => {
    for (let n = 0; ; n++) {
      const r = await put(rel).catch((e) => ({ status: 599, json: { message: (e as Error).message } as Record<string, any> }));
      if ((r.status !== 409 && r.status !== 429 && r.status < 500) || n >= 5) return r;
      await sleep(1500 * (n + 1) + Math.random() * 1500);
    }
  };
  let rel = `media/${day}/${path.basename(file)}`;
  let r = await upload(rel);
  if (r.status === 422) {
    // The name is taken today. The same bytes: nothing to do. Other bytes (another render of the same
    // story, or a different file that happens to share the name): this file gets a name of its own, so
    // a post never shows whatever was uploaded there first.
    const blob = crypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    const there = await gh("GET", `/repos/${CONFIG.mediaRepo}/contents/${rel}?ref=${CONFIG.mediaBranch}`);
    if (there.status === 200 && there.json.sha !== blob) {
      rel = rel.replace(/(\.\w+)$/, `-${blob.slice(0, 8)}$1`);
      r = await upload(rel);
    }
  }
  if (r.status >= 300 && r.status !== 422) throw new Error(`upload failed ${r.status}: ${JSON.stringify(r.json)}`);
  // Videos go through jsDelivr, which serves them as video/mp4 (raw.githubusercontent does not).
  const url = file.endsWith(".mp4")
    ? `https://cdn.jsdelivr.net/gh/${CONFIG.mediaRepo}@${CONFIG.mediaBranch}/${rel}`
    : `https://raw.githubusercontent.com/${CONFIG.mediaRepo}/${CONFIG.mediaBranch}/${rel}`;
  // jsDelivr can take a couple of minutes to see a new file (30 s cost us all of Christmas Day's stories).
  const until = Date.now() + (file.endsWith(".mp4") ? 240 : 60) * 1000;
  for (let i = 0; Date.now() < until; i++) {
    const head = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(20000) }).catch(() => undefined);
    if (head?.ok) return url;
    await sleep(Math.min(10000, 2000 + 1000 * i));
  }
  throw new Error(`hosted image never became reachable: ${url}`);
}

/* ---------- Instagram API (Instagram Login, graph.instagram.com) ---------- */

async function ig(pathPart: string, params: Record<string, string>, method: "GET" | "POST" = "POST") {
  const base = `https://${CONFIG.igApiHost}/${CONFIG.igApiVersion}/${pathPart}`;
  const qs = new URLSearchParams({ ...params, access_token: CONFIG.igToken });
  const res =
    method === "GET"
      ? await fetch(`${base}?${qs}`)
      : await fetch(base, { method: "POST", body: qs, headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  const json = (await res.json()) as Record<string, any>;
  if (!res.ok || json.error) throw new Error(`Instagram ${pathPart}: ${JSON.stringify(json.error ?? json)}`);
  return json;
}

async function waitReady(containerId: string) {
  for (let i = 0; i < 100; i++) {
    const s = await ig(containerId, { fields: "status_code,status" }, "GET");
    if (s.status_code === "FINISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`container ${containerId}: ${s.status}`);
    await sleep(3000);
  }
  throw new Error(`container ${containerId} not ready in time`);
}

// Tagged accounts are notified, and a tag is what lets them reshare. Up to 20 on a photo (Instagram's limit).
// A few sit in a row at the foot of the photo; many are spread over a grid so the bubbles don't stack.
const userTags = (handles: string[]) => (handles.length > 5 ? slideTags(handles) : JSON.stringify(handles.map((username, i) => ({ username, x: +(0.18 + 0.16 * i).toFixed(2), y: 0.9 }))));
const slideTags = (handles: string[]) =>
  JSON.stringify(handles.slice(0, 20).map((username, i) => ({ username, x: +(0.2 + 0.3 * (i % 3)).toFixed(2), y: +(0.3 + 0.1 * Math.floor(i / 3)).toFixed(2) })));
// A reel is tagged as a whole: no position.
const reelTags = (handles: string[]) => JSON.stringify(handles.slice(0, 20).map((username) => ({ username })));
// A story mentions them where their names are printed, low on the frame (templates.ts storyMotion).
const storyTags = (handles: string[]) => JSON.stringify(handles.slice(0, 20).map((username, i) => ({ username, x: +(0.2 + 0.3 * (i % 3)).toFixed(2), y: +(0.84 + 0.02 * Math.floor(i / 3)).toFixed(3) })));

// Accounts Instagram refused in this run. A mention of an account that isn't there is a dead link in our
// caption, so it comes out of the text too (unless we checked the account by hand: some just don't allow tags).
const refused = new Set<string>();
export function withoutDeadMentions(caption: string): string {
  for (const h of refused) caption = caption.replace(new RegExp(` ?\\(@${h.replace(/\./g, "\\.")}\\)| ?@${h.replace(/\./g, "\\.")}(?![\\w.]*\\w)`, "gi"), "");
  return caption.replace(/\n{3,}/g, "\n\n");
}

// Creates a media container; if Instagram refuses some tagged accounts (private, renamed, gone:
// code 110 / subcode 2207018 "Os seguintes usuários não podem ser acessados: a, b"), drop just those
// tags and try again, so one bad handle never blocks the whole post.
async function createMedia(params: Record<string, string>): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return (await ig(`${CONFIG.igUserId}/media`, params)).id;
    } catch (e) {
      const msg = (e as Error).message;
      if (!params.user_tags || params.collaborators || !/2207018|Invalid user id/.test(msg)) throw e; // with an invite in it, we can't tell which of the two was refused
      const named = /:\s*([^"]+?)"\s*,\s*"error_user_title/.exec(msg)?.[1] ?? "";
      const bad = new Set(named.split(/[,\s]+/).map((x) => x.replace(/^@/, "").toLowerCase()).filter(Boolean));
      const tags = JSON.parse(params.user_tags) as { username: string }[];
      const kept = bad.size ? tags.filter((t) => !bad.has(t.username.toLowerCase())) : [];
      console.log(`  tag refused (${[...bad].join(", ") || "unknown account"}), ${bad.size ? "dropping it" : "dropping this slide's tags"}`);
      if (kept.length === tags.length) throw e;
      if (bad.size) for (const h of markRefused([...bad])) refused.add(h);
      params = { ...params };
      if (kept.length) params.user_tags = JSON.stringify(kept);
      else delete params.user_tags;
    }
  }
  throw new Error("too many refused tags");
}

// Builds the full media container (uploads checked, video processed, caption and tags accepted)
// without publishing it. Used to validate queued posts hours ahead; unpublished containers expire.
// slideHandles[i]: accounts to tag on slide i (guides tag each night's artists and venue on its own slide).
export async function buildContainer(imageUrls: string[], caption: string, tagHandles: string[] = [], videoUrl?: string, slideHandles?: string[][]): Promise<string> {
  if (!CONFIG.igUserId || !CONFIG.igToken) throw new Error("IG_USER_ID and IG_ACCESS_TOKEN are required");
  const me = CONFIG.igUserId;
  let creationId: string;
  if (videoUrl && imageUrls.length > 1) {
    // Carousel: motion cover first, then the image slides (tags go on the first image).
    const children: string[] = [(await ig(`${me}/media`, { media_type: "VIDEO", video_url: videoUrl, is_carousel_item: "true" })).id];
    for (const [i, url] of imageUrls.slice(1).entries()) {
      const params: Record<string, string> = { image_url: url, is_carousel_item: "true" };
      if (slideHandles) {
        if (slideHandles[i + 1]?.length) params.user_tags = slideTags(slideHandles[i + 1]);
      } else if (i === 0 && tagHandles.length) params.user_tags = userTags(tagHandles);
      children.push(await createMedia(params));
    }
    for (const c of children) await waitReady(c);
    creationId = await parentContainer({ media_type: "CAROUSEL", children: children.join(","), caption }, tagHandles);
  } else if (imageUrls.length === 1) {
    creationId = await parentContainer({ image_url: imageUrls[0], caption, ...(tagHandles.length ? { user_tags: userTags(tagHandles) } : {}) }, tagHandles);
  } else {
    const children: string[] = [];
    for (const [i, url] of imageUrls.entries()) {
      const params: Record<string, string> = { image_url: url, is_carousel_item: "true" };
      if (slideHandles) {
        if (slideHandles[i]?.length) params.user_tags = slideTags(slideHandles[i]);
      } else if (i === 0 && tagHandles.length) params.user_tags = userTags(tagHandles);
      children.push(await createMedia(params));
    }
    for (const c of children) await waitReady(c);
    creationId = await parentContainer({ media_type: "CAROUSEL", children: children.join(","), caption }, tagHandles);
  }
  await waitReady(creationId);
  return creationId;
}

// Parent container with a collab invite: the tagged artists get an invite in their notifications
// and, if they accept, the post shows on their profile too. If Instagram refuses the invite
// (private account, invites off), build it again without one so the post still goes out.
async function parentContainer(params: Record<string, string>, tagHandles: string[], collab = true): Promise<string> {
  const me = CONFIG.igUserId;
  if (params.caption) params = { ...params, caption: withoutDeadMentions(params.caption) };
  tagHandles = tagHandles.filter((h) => !refused.has(h.toLowerCase()));
  const invite = (hs: string[]) => createMedia({ ...params, collaborators: JSON.stringify(hs.slice(0, 3)) });
  if (!collab || !tagHandles.length) return await createMedia(params);
  try {
    return await invite(tagHandles);
  } catch (e) {
    console.log(`  collab invite refused, posting without it: ${(e as Error).message.slice(0, 160)}`);
    // Was it the invite, or an account that doesn't exist? Building it without the invite tells us which.
    const n = refused.size, id = await createMedia(params);
    const left = tagHandles.filter((h) => !refused.has(h.toLowerCase()));
    if (refused.size > n && left.length) return await invite(left).catch(() => id);
    // One of the three may not take invites (a festival, a pope): the main name still gets theirs. An accepted
    // invite puts the post on their profile, in front of their followers: the best thing that can happen to it.
    return left.length > 1 ? await invite(left.slice(0, 1)).catch(() => id) : id;
  }
}

export async function publishToInstagram(imageUrls: string[], caption: string, tagHandles: string[] = [], videoUrl?: string, slideHandles?: string[][]): Promise<string> {
  const creationId = await buildContainer(imageUrls, caption, tagHandles, videoUrl, slideHandles);
  const pub = await ig(`${CONFIG.igUserId}/media_publish`, { creation_id: creationId });
  return pub.id;
}

// collab: also invite the first accounts to share it as their own post (not for the weekly round-up, which is nobody's in particular).
// Reel: one vertical video, shown in the Reels tab and on the profile grid, with our own frame as its cover.
// The API takes no music from Instagram's library: the sound is whatever is in the file (our narration and loop).
export async function buildReel(videoUrl: string, caption: string, tagHandles: string[] = [], coverUrl?: string, collab = true): Promise<string> {
  if (!CONFIG.igUserId || !CONFIG.igToken) throw new Error("IG_USER_ID and IG_ACCESS_TOKEN are required");
  const params: Record<string, string> = { media_type: "REELS", video_url: videoUrl, caption, share_to_feed: "true", ...(tagHandles.length ? { user_tags: reelTags(tagHandles) } : {}), ...(coverUrl ? { cover_url: coverUrl } : {}) };
  const id = await parentContainer(params, tagHandles, collab);
  await waitReady(id);
  return id;
}
export async function publishReel(videoUrl: string, caption: string, tagHandles: string[] = [], coverUrl?: string, collab = true): Promise<string> {
  const id = await buildReel(videoUrl, caption, tagHandles, coverUrl, collab);
  return (await ig(`${CONFIG.igUserId}/media_publish`, { creation_id: id })).id;
}

export async function refreshIgToken(): Promise<{ token: string; expiresInDays: number }> {
  if (CONFIG.igApiHost !== "graph.instagram.com") return { token: CONFIG.igToken, expiresInDays: Infinity }; // system-user tokens never expire
  const res = await fetch(
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(CONFIG.igToken)}`,
  );
  const json = (await res.json()) as Record<string, any>;
  if (!res.ok || json.error) throw new Error(`refresh failed: ${JSON.stringify(json.error ?? json)}`);
  return { token: json.access_token, expiresInDays: Math.round(json.expires_in / 86400) };
}

// Story: a single 9:16 image or clip. Stickers (polls, links) and Instagram's music aren't available through
// the API: the sound is in the clip itself. Mentions are: everybody in the post is mentioned, so they get it in
// their messages and can add it to their own story.
export async function buildStory(mediaUrl: string, tagHandles: string[] = []): Promise<string> {
  const media: Record<string, string> = /\.mp4(\?|$)/i.test(mediaUrl) ? { video_url: mediaUrl } : { image_url: mediaUrl };
  const params = { media_type: "STORIES", ...media, ...(tagHandles.length ? { user_tags: storyTags(tagHandles) } : {}) };
  let id: string;
  try {
    id = await createMedia(params);
  } catch (e) {
    if (!tagHandles.length) throw e;
    console.log(`  story mentions refused, going without: ${(e as Error).message.slice(0, 160)}`);
    id = await createMedia({ media_type: "STORIES", ...media });
  }
  await waitReady(id);
  return id;
}
export async function publishStory(mediaUrl: string, tagHandles: string[] = []): Promise<string> {
  const id = await buildStory(mediaUrl, tagHandles);
  return (await ig(`${CONFIG.igUserId}/media_publish`, { creation_id: id })).id;
}
