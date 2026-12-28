// Publishes the queued post whose slot time has come (prepared and validated hours earlier by
// `npm run prepare`). No writing or rendering here: it only builds the container and publishes,
// so it takes a minute. Posts not published within PUBLISH_WINDOW_H of their time expire.
// A post goes out at its time unless the editor dropped it on Telegram (approvals.ts): silence is a yes.
// What happened to each post is shown back on Telegram by approvals.ts at the end of the run.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { CONFIG } from "./config.ts";
import { loadQueue, saveQueue, storyMentions, expireOld, PUBLISH_WINDOW_H, tooOld, type QueueItem } from "./queue.ts";
import { awaitingApproval } from "./approvals.ts";
import { findManualPost, manualDeadline } from "./handoff.ts";
import { writeQueueReport } from "./queue-status.ts";
import { publishToInstagram, publishStory, publishReel } from "./publish.ts";
import { saveArticle } from "./articles.ts";
import { loadState, saveState } from "./state.ts";

const dry = process.argv.includes("--dry");
const now = Date.now();
const q = loadQueue();

let changed = expireOld(q, now);

// Last line of defence: we're a news channel, old news never goes out.
for (const i of q.filter((i) => i.status === "ready" && Date.parse(i.at) <= now && tooOld(i, now))) {
  i.status = "skipped";
  i.error = "news too old to publish";
  changed = true;
  console.log(`skipped (too old): ${i.key} (${i.headline})`);
}
// A late guide waits for the morning (09:00 UTC) rather than going out in the middle of the night.
const heldForMorning = (i: (typeof q)[number]) => i.kind === "agenda" && now - Date.parse(i.at) > PUBLISH_WINDOW_H * 36e5 && new Date(now).getUTCHours() < 9;
for (const i of q.filter((i) => i.status === "ready" && Date.parse(i.at) <= now && awaitingApproval(i, now))) console.log(`held for the editor on Telegram: ${i.key}`);
const due = q.filter((i) => i.status === "ready" && Date.parse(i.at) <= now && !heldForMorning(i) && !awaitingApproval(i, now)).sort((a, b) => Number(Boolean(b.asap)) - Number(Boolean(a.asap)) || Date.parse(a.at) - Date.parse(b.at))[0];
async function publishStories(i: QueueItem): Promise<string[]> {
  const ids: string[] = [];
  for (const [n, v] of (i.storyVideos?.length ? i.storyVideos : i.storyUrl ? [i.storyUrl] : []).entries()) {
    try {
      const id = await publishStory(v, storyMentions(i, n));
      ids.push(id);
      console.log(`  ✓ story: ${id}`);
    } catch (e) {
      console.warn(`  story failed${i.kind === "today" ? "" : " (the post is out)"}: ${(e as Error).message.slice(0, 160)}`);
    }
  }
  // Instagram refused the clip: the still version goes out instead.
  if (!ids.length && i.storyVideos?.length && i.storyUrl) {
    await publishStory(i.storyUrl, i.handles.slice(0, 20)).then((id) => { ids.push(id); console.log(`  ✓ story (still): ${id}`); }, (e: Error) => console.warn(`  still story failed: ${e.message.slice(0, 160)}`));
  }
  return ids;
}

function markPosted(i: QueueItem, id: string | undefined) {
  i.status = "posted";
  if (id) i.igMediaId = id;
  i.publishedAt = new Date().toISOString();
  const at = i.publishedAt;
  if (i.kind !== "today" && i.kind !== "reel") saveArticle({ ...i.article, date: at, ...(id ? { igMediaId: id } : {}) }); // stories only: no article
  const state = loadState();
  state.posted.push({ ...i.posted, at, ...(id ? { igMediaId: id } : {}) });
  saveState(state);
}

async function publishNow(i: QueueItem) {
  if (i.kind === "today") {
    // Stories only. Fails (and retries on the next trigger) only if none went out.
    const ids = await publishStories(i);
    if (!ids.length) throw new Error("no story published");
    markPosted(i, ids[0]);
    return;
  }
  if (i.kind === "reel") {
    // The reel retells a post that already has its article on the site: only the reel itself is new.
    const id = await publishReel(i.videoUrl!, i.caption, i.handles, i.urls[0], i.slot !== "pt-week");
    markPosted(i, id);
    console.log(`  ✓ reel published on Instagram: ${id}`);
    return;
  }
  let id: string;
  try {
    id = await publishToInstagram(i.urls, i.caption, i.handles, i.videoUrl, i.slideHandles);
  } catch (e) {
    if (!i.videoUrl) throw e;
    console.warn(`  video carousel failed (${(e as Error).message.slice(0, 160)}), posting images only`);
    id = await publishToInstagram(i.urls, i.caption, i.handles, undefined, i.slideHandles);
  }
  markPosted(i, id);
  console.log(`  ✓ published on Instagram: ${id}`);
  await publishStories(i);
}

// Posts the editor took to publish from the phone (📲 on Telegram): done when the post shows up on
// Instagram; past the deadline we publish it ourselves, without music.
let handled: QueueItem | undefined;
for (const i of q.filter((i) => i.status === "manual")) {
  if (dry || !CONFIG.igToken) break;
  const found = await findManualPost(i, i.manualSentAt ?? i.at).catch(() => undefined);
  if (found) {
    console.log(`hand-off done: ${i.key} — posted from the phone (${found})`);
    markPosted(i, found);
    i.manualBy = "phone";
    await publishStories(i);
    changed = true;
    handled = i;
  } else if (now > manualDeadline(i)) {
    console.log(`hand-off timed out: ${i.key}, publishing without music`);
    try {
      await publishNow(i);
      i.manualBy = "auto";
    } catch (e) {
      i.error = (e as Error).message.slice(0, 300);
      console.error(`  ✗ publish failed: ${i.error}`);
    }
    changed = true;
    handled = i;
  } else console.log(`hand-off waiting: ${i.key} (until ${new Date(manualDeadline(i)).toISOString().slice(11, 16)} UTC)`);
}

if (!due) {
  console.log("publish: nothing due");
} else {
  console.log(`publish: ${due.key} — ${due.headline} (planned ${due.at.slice(11, 16)} UTC)`);
  if (dry) {
    console.log("  dry run: not publishing");
  } else {
    try {
      // Already on Instagram? (posted by hand from the preview, or a run that published and died before
      // saving.) Then it only needs recording: never the same post twice.
      const already = due.kind === "today" ? undefined : await findManualPost(due, due.previewAt ?? due.preparedAt).catch(() => undefined);
      if (already) {
        console.log(`  already on Instagram (${already}): recording it`);
        markPosted(due, already);
        due.manualBy = "phone";
        await publishStories(due);
      } else await publishNow(due);
      due.error = undefined;
    } catch (e) {
      due.error = (e as Error).message.slice(0, 300);
      console.error(`  ✗ publish failed: ${due.error}`);
      // stays "ready": the next trigger retries until the window closes
    }
    changed = true;
  }
}

if (changed && !dry) {
  saveQueue(q);
  writeQueueReport();
  if (process.env.GITHUB_ACTIONS) {
    const sh = (cmd: string, a: string[]) => spawnSync(cmd, a, { stdio: "inherit" }).status === 0;
    // --autostash below: files other steps changed and didn't commit (the Telegram offset, for one) used
    // to make the pull refuse, so the push never happened and the published post was only saved if the
    // run reached its last step.
    sh("git", ["add", "state/queue.json", "reports/fila.md", "state/state.json", "state/articles.json", ...(fs.existsSync("state/identities.json") ? ["state/identities.json"] : [])]);
    if (spawnSync("git", ["diff", "--cached", "--quiet"]).status !== 0) {
      sh("git", ["commit", "-q", "-m", `publish: ${due?.key ?? handled?.key ?? "queue"}`]);
      for (let i = 0; i < 3; i++) if ((sh("git", ["pull", "-q", "--rebase", "--autostash", "-X", "theirs"]) || (sh("git", ["rebase", "--abort"]), false)) && sh("git", ["push", "-q"])) break;
      if ((due?.status === "posted" && due.kind !== "today" && due.kind !== "reel") || handled?.status === "posted") sh("gh", ["workflow", "run", "site.yml"]);
    }
  }
}
if (due && due.status !== "posted" && !dry && CONFIG.igToken) process.exitCode = 1;
process.exit();
