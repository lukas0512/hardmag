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

Reels: `src/reel.ts` (script → `src/voice.ts` narration → `src/beat.ts` loop → video), scheduled by `src/reel-slot.ts`: one a day (the day's strongest story) and "the week in club culture" on Sundays. Two open voices, both local (`src/voice.ts`): the storyteller (Chatterbox, with a dial for feeling; a Python environment in `~/.cache/hardmag-voice2` set up with `uv`, about 1 GB plus 3 GB of model in the Hugging Face cache; every clip is transcribed and compared with the script before it is used, `src/voice-expressive.py`) and the plain voice it falls back to (Kokoro, `~/.cache/hardmag-tts`, 400 MB). `HARDMAG_VOICE_ENGINE=plain` uses only the plain one. Every fact is a scene of its own (`src/templates.ts` reel): a collage of the story's photos and a cutting of its headline, two bands of photo, a figure that counts up, or somebody's own words when the post quotes them, with a label (WHERE, HOW MUCH), words that land as the voice says them, and a different cut between scenes. More photos of the same story come from `storyExtras` in `src/cover.ts`, under the cover rule at its strictest.
Cover photos: `src/cover.ts`. The cover shows who the headline is about, or no photo at all.

Pipeline: `src/fetch.ts` (RSS + article + image) → `src/write.ts` (`claude -p`: pick + write) → `src/templates.ts` + `src/render.ts` (HTML → JPEG) → `src/publish.ts` (GitHub-hosted image → Instagram Graph API). Scheduled by `.github/workflows/post.yml`.
