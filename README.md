# HARDMAG

Automated Instagram news magazine for techno & house. Every run it reads 12 electronic music feeds, lets Claude (via Claude Code, on a Claude subscription) pick and write the best story, renders a branded 2-slide carousel, and publishes it through the Instagram API.

- Setup / go-live guide (PT): [docs/ATIVACAO.md](docs/ATIVACAO.md)
- Brand identity (PT): [brand/IDENTIDADE.md](brand/IDENTIDADE.md)

```bash
npm install && npx playwright install --only-shell chromium
npm run preview        # render 4 posts into out/, publish nothing
npm run run            # one live post
npm run brand          # rebuild the brand kit in brand/kit/
npm run ig-check       # verify the Instagram token, print IG_USER_ID
npm run refresh-token  # renew the 60-day Instagram token
npm run reel -- <queue key or slug>   # render a narrated reel of a queued post into out/ (publishes nothing)
```

Reels: `src/reel.ts` (script → `src/voice.ts` narration → `src/beat.ts` loop → video), scheduled by `src/reel-slot.ts`: one at the end of the afternoon (`pt-reel`, the day's strongest story), a second in the evening when there is another solid story (`pt-reel2`), and "the week in club culture" on Sundays. Reels are what reaches people who don't follow us yet. Two open voices, both local (`src/voice.ts`): the storyteller (Chatterbox, with a dial for feeling; a Python environment in `~/.cache/hardmag-voice2` set up with `uv`, about 1 GB plus 3 GB of model in the Hugging Face cache; every clip is transcribed and compared with the script before it is used, `src/voice-expressive.py`) and the plain voice it falls back to (Kokoro, `~/.cache/hardmag-tts`, 400 MB). `HARDMAG_VOICE_ENGINE=plain` uses only the plain one. Every fact is a scene of its own (`src/templates.ts` reel): a collage of the story's photos and a cutting of its headline, two bands of photo, a figure that counts up, or somebody's own words when the post quotes them, with a label (WHERE, HOW MUCH), words that land as the voice says them, and a different cut between scenes. More photos of the same story come from `storyExtras` in `src/cover.ts`, under the cover rule at its strictest. The photos are not flat: `src/depth.ts` measures how far each part of a photo is (Depth Anything V2 Small, in the storyteller's Python environment) and the reel's camera drifts through it, near things sliding against far ones (`REEL_DEPTH=0` turns it off; drawn graphics such as flyers stay flat).

Film in reels (`src/clips.ts`): a fact scene plays a clip of the story's subject when we have one we may use, with its label, a running clock and its credit on screen, never its sound; the credit also goes in the caption (🎥) and the Telegram preview says which film it is. Clips come from `state/clips.json` (files in `clips/` or a `url`; `names` as our headlines write them; `credit`; `start`, the second where the part to use begins; `permission`: who said yes, where and when, or the free licence). Nothing is taken from YouTube, Instagram or TikTok, and no stock footage. `REEL_COMMONS=1` also asks the subject's Wikimedia Commons category (off by default: rare, and a club's film shows other DJs too). `npm run reel -- <slug> --clip FILE` tries a clip without publishing. A reel made again with the same words keeps its voice recording.
Cover photos: `src/cover.ts`. The cover shows who the headline is about, or no photo at all.

Pipeline: `src/fetch.ts` (RSS + article + image) → `src/write.ts` (`claude -p`: pick + write) → `src/templates.ts` + `src/render.ts` (HTML → JPEG) → `src/publish.ts` (GitHub-hosted image → Instagram Graph API). Scheduled by `.github/workflows/post.yml`.

Repetition: an artist rests 60 days between posts, whichever the format (`src/spotlight.ts`, `ARTIST_REPEAT_DAYS`), and the writer is given every headline we already ran about them. Artists come from `state/spotlight.json` (proven account and a free photo on their Wikipedia page, or one we were given). A poll starts from the week's news, is compared by the code with every question ever asked (`askedBefore` in `src/formats.ts`), and never comes within two days of another; with nothing new to ask, the slot stays empty.

Performance (`src/insights.ts` → `reports/desempenho.md`): posts and reels of the last 30 days, by the typical post (median) and the share that got any reaction, never the average. The editor sees the stories that travelled as a hint. Views, reach, saves and shares need an Instagram token with the insights permission (`npm run ig-setup`).

Names and accounts (`src/identity.ts`): every artist, label and club in a post is spelled the way they write it and tagged (up to 20), but only when the account is proven theirs: checked by hand (`state/handles.json`, always wins), linked from their own Shotgun page or website, or confirmed by independent sources (Wikidata, MusicBrainz, pages that link it, opened and checked by our code). One-word names need two sources. The proof is kept in `state/identities.json`; no proof, no tag. `node src/identity.ts "Name" --web` looks somebody up; `--pending` goes through the names still waiting.

Music (`src/music.ts`, `src/groove.ts`): every post's story moves and has sound, and so has the first slide of a carousel. First a track by the artist, then one of the post's genre, both only with written permission (`state/music.json`, files in `music/`); otherwise our own loop in the genre (house, techno, hard techno, fast groove, bouncy, minimal, calm). `node src/groove.ts out/grooves` writes one of each to listen to.

The guide as a reel (`src/guide-reel.ts`): when "This week" (Monday) or "This weekend" (Thursday night) is prepared, up to five of its nights are kept with each headliner's own photo (their Wikipedia page's free photo, else their portrait on Shotgun; a night without one is left out). The next daily reel (Monday, and Friday for the weekend) is then the guide itself, night by night, narrated, with the nights' accounts tagged in the caption; if it cannot be made, the day's story goes out as usual. Try one without publishing: `node src/run.ts --slot pt-midday --format week --dry`, then `node src/guide-reel.ts out/<slug>/guide-reel.json`.

A city by its numbers (`src/city.ts`): clubs with the most nights, most booked DJs, sounds and ticket prices over the next 30 days, counted from the house and techno nights listed on Shotgun and in Lux Frágil's own programme, with the accounts tagged. A count, never a "best". On the first Wednesday of the month (Lisbon) and the third (Porto) at midday, prepared on the VPS. To try one: `node src/run.ts --slot pt-midday --format city --city Lisbon --dry` (or `Porto`) renders it without publishing; it needs a machine where Shotgun opens.

Where things run: GitHub publishes; the VPS prepares the Shotgun guides and the day's stories and starts GitHub's run every 20 minutes (`scripts/vps/README.md`). Nothing is started from the Mac any more.
