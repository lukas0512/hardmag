# HARDMAG on the VPS

Since 2026-12-20 the jobs that used to start on the Mac start on the VPS (`ssh komplex-vps`), from systemd
timers of the user `komplex`. GitHub still publishes (`.github/workflows/post.yml`); the VPS only prepares
what GitHub's servers cannot (Shotgun blocks them) and starts GitHub's run.

| timer | when (Europe/Lisbon) | what |
|---|---|---|
| `hardmag-guides` | Sun 20:00, Mon/Tue/Wed 08:00 and 10:30, Thu 12:30, 18:00, 21:00, Fri 08:00 and 10:30 | "This week" (Monday midday) and "This weekend" (Thursday night), when one is missing; "Lisbon by numbers" on the first Wednesday of the month and "Porto by numbers" on the third, at midday |
| `hardmag-today` | every day 14:15, and 15:45 in case that one failed | "Today in Lisbon & Porto" stories |
| `hardmag-trigger` | every 20 minutes | `gh workflow run post.yml` (GitHub's own clock skips runs) |

Layout on the VPS, all inside `~/hardmag-work/` so nothing of the other projects there is touched:
`hardmag/` (a clone only these jobs edit), `bin/guides-local.sh` (copy of `scripts/guides-local.sh`),
`.npm-cache/`. Logs: `~/logs/hardmag-*.log`. `hardmag/.env` holds only the Telegram bot, for the warning a
failed run sends. GitHub and Claude use the sign-ins already on the VPS (`gh`, `claude`).

`HARDMAG_CLONE=1` in the services tells the script that the folder is its own: if an earlier run left it dirty or in
the middle of a merge, it saves what it finds in `~/hardmag-work/leftovers/` and starts again from GitHub.

Install or update (from the Mac, in the project folder):

```bash
scp scripts/guides-local.sh komplex-vps:hardmag-work/bin/ && scp scripts/vps/hardmag-*.{service,timer} komplex-vps:.config/systemd/user/ && ssh komplex-vps 'systemctl --user daemon-reload && systemctl --user enable --now hardmag-guides.timer hardmag-today.timer hardmag-trigger.timer'
```

After `package-lock.json` changes: `ssh komplex-vps 'cd ~/hardmag-work/hardmag && git pull -q && npm ci --cache ~/hardmag-work/.npm-cache && npx playwright install chromium'`.

See them: `ssh komplex-vps 'systemctl --user list-timers "hardmag-*"; tail -30 ~/logs/hardmag-guides.log'`.
Run one now: `ssh komplex-vps 'systemctl --user start hardmag-guides.service'`.

The Mac's launchd jobs (`pt.hardmag.guides`, `.today`, `.trigger`) are unloaded and kept as `*.plist.off`
in `~/Library/LaunchAgents/`.
