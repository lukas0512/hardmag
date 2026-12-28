#!/usr/bin/env bash
# Prepares the Shotgun guides where Shotgun opens: it blocks GitHub's servers, but opens from the VPS
# (checked on 2026-12-20) and from the Mac. Since 2026-12-20 the job lives on the VPS (komplex-vps), in a
# clone of its own that nothing else edits, started by systemd timers (templates: scripts/vps/); the Mac's
# launchd jobs are off. The same script still runs on a Mac (bash).
# "This week" goes out Monday midday (prepared from Sunday evening, retried until Tuesday midday);
# "This weekend" goes out Thursday night (retried until Friday midday).
# The post goes in the queue and GitHub publishes it at its time, with its own Instagram token.
# "Lisbon by numbers" (src/city.ts) goes out on the first Wednesday of the month at midday, "Porto by numbers" on the third.
# "guides-local.sh today": the daily "Today in Lisbon & Porto" stories (src/today.ts), every afternoon.
# HARDMAG_DIR: the project's folder (default: the one this script is in). .env there, when it exists,
# gives the Telegram bot for the failure warning; nothing else is read from it.
set -e
job=${1:-guides}
cd "${HARDMAG_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
export PATH="/opt/homebrew/bin:$HOME/.local/bin:$PATH"
where=$(uname -s | sed 's/Darwin/Mac/; s/Linux/VPS/')
echo "--- $(date -u +%FT%TZ) $job ($where)"
# One run at a time: two of them would both push the queue.
if command -v flock >/dev/null; then exec 9>"${TMPDIR:-/tmp}/hardmag-guides.lock"; flock -w 1800 9; fi
# A run that fails says so on Telegram. In December 2026 this job stopped at "git pull" for three weeks
# (the Mac's project folder had an unresolved merge conflict) and nobody knew: no guide went out.
warn() {
  node --env-file-if-exists=.env -e 'if (process.env.TELEGRAM_BOT_TOKEN) fetch("https://api.telegram.org/bot" + process.env.TELEGRAM_BOT_TOKEN + "/sendMessage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: process.argv[1] }) }).catch(() => {})' "$1" 2>/dev/null || true
}
trap 'warn "⚠️ HARDMAG: a tarefa que prepara os guias ($job, $where) falhou. Enquanto não for resolvido, esse guia não sai. Abre uma sessão do Claude no projeto e pede para ver o registo dos guias."' ERR
# The queue changes on GitHub all day: bring it in, put ours on top, and try again if somebody pushed meanwhile.
send() {
  for n in 1 2 3 4; do
    # From the second try on, where both sides changed the same lines ours stays (as in post.yml).
    if git pull -q --rebase --autostash $([ $n -gt 1 ] && echo "-X theirs") && git push -q; then return 0; fi
    git rebase --abort 2>/dev/null || true
    sleep 8
  done
  return 1
}
# Starting point: the project as it is on GitHub. HARDMAG_CLONE=1 (set in the VPS's systemd units) says that this
# folder is a clone only these jobs write to: whatever an earlier run left half done is put aside in
# ../leftovers/ and the clone goes back to GitHub's version. Without it (a Mac, where people work in the folder)
# nothing is ever thrown away. On 26 December 2026 one run left two state files changed, the next pull ended in a
# merge conflict, and from then on every run died here: two days without stories and no "This week".
bring_in() {
  if [ "$HARDMAG_CLONE" != 1 ]; then git pull -q --rebase --autostash || return 1; return 0; fi
  if [ -z "$(git status --porcelain --untracked-files=no)" ] && git pull -q --rebase; then return 0; fi
  local keep="../leftovers/$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$keep"
  git status --short > "$keep/status.txt" || true
  git diff HEAD > "$keep/changes.patch" 2>/dev/null || true
  git rebase --abort 2>/dev/null || true
  git merge --abort 2>/dev/null || true
  git fetch -q origin main || return 1
  git format-patch -q -o "$keep" origin/main..HEAD >/dev/null 2>&1 || true
  git checkout -q -f -B main origin/main && git reset -q --hard origin/main || return 1
  echo "the clone was not clean: back to GitHub's version (what was there is in $keep)"
  ls -1d ../leftovers/*/ 2>/dev/null | sort | head -n -15 | xargs -r rm -rf # the last 15 are enough
}
bring_in
# New dependencies since the last install (only in the clone: elsewhere that is the owner's business).
if [ "$HARDMAG_CLONE" = 1 ] && [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund --cache ../.npm-cache
  npx playwright install chromium
fi
if [ "$job" = "today" ]; then
  day=$(TZ=Europe/Lisbon date +%F)
  GITHUB_TOKEN=$(gh auth token) MEDIA_REPO=lukas0512/hardmag IG_ACCESS_TOKEN= IG_USER_ID= node src/today.ts --day $day
  for f in state/queue.json reports/fila.md state/shotgun-handles.json state/handles-pending.json state/identities.json; do if [ -e "$f" ]; then git add "$f"; fi; done
  git commit -q -m "queue: $day-pt-today (prepared on the $where)" || true
  send
  echo "done: $day-pt-today"
  exit 0
fi
# Which guide is missing right now? Prints "day slot format", or nothing when every guide is in.
# The job runs several times a week (see the timers), so a machine that was off on Sunday evening still
# gets "This week" out on Monday or Tuesday, and "This weekend" on Thursday night or Friday midday.
target=$(python3 - <<'PY'
import json, os, datetime as dt
q = json.load(open('state/queue.json'))
# HARDMAG_NOW=2027-01-06T08:00 HARDMAG_PLAN=1: print what the job would do at that moment, and stop.
now = dt.datetime.fromisoformat(os.environ['HARDMAG_NOW']) if os.environ.get('HARDMAG_NOW') else dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)
today = now.date()
wd = today.weekday()  # Monday = 0
def guide(fmt, since):  # this guide is already queued or out
    return any((i.get('article') or {}).get('slot') == fmt and i['day'] >= since.isoformat() and i['status'] in ('ready', 'posted', 'manual') for i in q)
def free(day, slot, hh, mm):  # the slot is still ahead (45 min to prepare) and nothing went out in it
    taken = any(i['key'] == f'{day}-{slot}' and i['status'] in ('posted', 'manual') for i in q)
    return day >= today and not taken and now < dt.datetime.combine(day, dt.time(hh, mm)) - dt.timedelta(minutes=45)
out = ''
# This week (Mon-Sun): Monday midday. Prepared from Sunday evening, retried until Tuesday midday.
monday = today + dt.timedelta(days=1) if wd == 6 else today - dt.timedelta(days=wd)
if ((wd == 6 and now.hour >= 17) or wd in (0, 1)) and not guide('week', monday):
    for day in (monday, monday + dt.timedelta(days=1)):
        if free(day, 'pt-midday', 12, 15):
            out = f'{day} pt-midday week'
            break
# This weekend (Fri-Sun): Thursday night. Retried until Friday midday.
if not out and wd in (3, 4):
    thursday = today - dt.timedelta(days=wd - 3)
    if not guide('agenda', thursday):
        for day, slot, hh, mm in ((thursday, 'pt-night', 22, 30), (thursday + dt.timedelta(days=1), 'pt-midday', 12, 15)):
            if free(day, slot, hh, mm):
                out = f'{day} {slot} agenda'
                break
# A city by its numbers: Lisbon on the month's first Wednesday, Porto on the third.
if not out and wd == 2 and not guide('city', today) and free(today, 'pt-midday', 12, 15):
    city = {0: 'Lisbon', 2: 'Porto'}.get((today.day - 1) // 7)
    if city:
        out = f'{today} pt-midday city:{city}'
print(out)
PY
)
if [ -n "$HARDMAG_PLAN" ]; then echo "plan: ${target:-nothing}"; exit 0; fi
if [ -z "$target" ]; then echo "no guide to prepare now"; exit 0; fi
day=${target%% *}; rest=${target#* }; slot=${rest%% *}; fmt=${rest#* }
city=; case $fmt in city:*) city=${fmt#city:}; fmt=city;; esac
echo "preparing $fmt $city for $day $slot"
# --guide-only: the guide replaces whatever is queued in that slot, and if Shotgun can't be read
# the slot is left untouched (the next run tries again).
GITHUB_TOKEN=$(gh auth token) MEDIA_REPO=lukas0512/hardmag IG_ACCESS_TOKEN= IG_USER_ID= node src/run.ts --slot $slot --prepare $day --format $fmt ${city:+--city $city} --guide-only
for f in state/queue.json state/state.json state/articles.json reports/fila.md state/shotgun-handles.json state/handles-pending.json state/identities.json state/photos.json; do if [ -e "$f" ]; then git add "$f"; fi; done
git commit -q -m "queue: $day-$slot (prepared on the $where)" || true
send
echo "done: $day-$slot"
