#!/bin/zsh
# Prepares the Shotgun guides on this Mac: Shotgun blocks GitHub's servers, but opens normally here.
# "This week" goes out Monday midday (prepared from Sunday evening, retried until Tuesday midday);
# "This weekend" goes out Thursday night (retried until Friday midday).
# The post goes in the queue and GitHub publishes it at its time, with its own Instagram token.
# Run by ~/Library/LaunchAgents/pt.hardmag.guides.plist (template: scripts/pt.hardmag.guides.plist).
# "guides-local.sh today": the daily "Today in Lisbon & Porto" stories (src/today.ts), every afternoon,
# run by ~/Library/LaunchAgents/pt.hardmag.today.plist (template: scripts/pt.hardmag.today.plist).
set -e
cd /Users/lukasgalhardo/HardMag
export PATH=/opt/homebrew/bin:/Users/lukasgalhardo/.local/bin:/usr/bin:/bin
echo "--- $(date -u +%FT%TZ)"
git pull -q --rebase --autostash
if [ "$1" = "today" ]; then
  day=$(TZ=Europe/Lisbon date +%F)
  GITHUB_TOKEN=$(gh auth token) MEDIA_REPO=lukas0512/hardmag IG_ACCESS_TOKEN= IG_USER_ID= node src/today.ts --day $day
  for f in state/queue.json reports/fila.md state/shotgun-handles.json; do [ -e "$f" ] && git add "$f"; done
  git commit -q -m "queue: $day-pt-today (prepared on the Mac)" || true
  git pull -q --rebase --autostash && git push -q
  echo "done: $day-pt-today"
  exit 0
fi
# Which guide is missing right now? Prints "day slot format", or nothing when every guide is in.
# The job runs several times a week (see the plist), so a Mac that was off on Sunday evening still
# gets "This week" out on Monday or Tuesday, and "This weekend" on Thursday night or Friday midday.
target=$(python3 - <<'PY'
import json, datetime as dt
q = json.load(open('state/queue.json'))
now = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)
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
print(out)
PY
)
if [ -z "$target" ]; then echo "no guide to prepare now"; exit 0; fi
day=${target%% *}; rest=${target#* }; slot=${rest%% *}; fmt=${rest#* }
echo "preparing $fmt for $day $slot"
# --guide-only: the guide replaces whatever is queued in that slot, and if Shotgun can't be read
# the slot is left untouched (the next run tries again).
GITHUB_TOKEN=$(gh auth token) MEDIA_REPO=lukas0512/hardmag IG_ACCESS_TOKEN= IG_USER_ID= node src/run.ts --slot $slot --prepare $day --format $fmt --guide-only
for f in state/queue.json state/state.json state/articles.json reports/fila.md state/shotgun-handles.json state/handles-pending.json state/photos.json; do [ -e "$f" ] && git add "$f"; done
git commit -q -m "queue: $day-$slot (prepared on the Mac)" || true
git pull -q --rebase --autostash && git push -q
echo "done: $day-$slot"
