// Scheduler brain, run on every trigger: prints for $GITHUB_OUTPUT whether a queued post is due
// (publish=1) and which slot to prepare next (prepare="YYYY-MM-DD slot"), if any.
import { plan, loadQueue } from "./queue.ts";

const now = process.env.NOW ? new Date(process.env.NOW) : new Date();
const p = plan(now, process.env.PAUSE_UNTIL ?? "");
// Don't burn Claude runs on a slot that already failed twice today.
let prepare = p.prepare;
if (prepare) {
  const key = prepare.replace(" ", "-");
  if (loadQueue().filter((i) => i.key === key && i.status === "failed").length >= 2) prepare = undefined;
}
console.error(`plan @ ${now.toISOString().slice(0, 16)}: publish ${p.publish ?? "-"}, prepare ${prepare ?? "-"}${p.refresh ? " (refresh)" : ""}, radar ${p.radar ? "yes" : "-"}`);
// Posts the editor took to publish from the phone are checked on every trigger too.
const waiting = loadQueue().some((i) => i.status === "manual");
console.log(`publish=${p.publish || waiting ? 1 : ""}`);
console.log(`prepare_day=${prepare?.split(" ")[0] ?? ""}`);
console.log(`prepare_slot=${prepare?.split(" ")[1] ?? ""}`);
// Refresh keeps the slot's scope: a news item that came from the whole pool may look at the whole pool again.
const item = prepare && p.refresh ? loadQueue().find((i) => i.key === prepare!.replace(" ", "-") && i.status === "ready") : undefined;
// Refreshing a fallback poll: a Portuguese story first, otherwise any good story (a day of polls is worse).
const extra = item?.kind === "poll" ? " --any --last" : item?.kind === "news" && item.article.beat !== "pt" ? " --any" : "";
console.log(`prepare_extra=${p.refresh ? `--refresh${extra}` : ""}`);
console.log(`radar=${p.radar ? 1 : ""}`);
