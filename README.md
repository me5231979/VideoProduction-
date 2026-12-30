# Training Video Pipeline

Programmatic production of training videos. End-to-end: outline → script → narration (and optional avatar) → composed MP4 → copy to your Desktop.

## Stack

| Stage | Tool | Why |
| --- | --- | --- |
| Scriptwriting | Claude API (`@anthropic-ai/sdk`) | Turns a 5-line outline into a structured scene-by-scene script. |
| Avatar segments | Synthesia API (opt-in) | Talking-head narration. Disabled unless `SYNTHESIA_ENABLED=true` and `SYNTHESIA_API_KEY` are set. |
| Narration TTS | ElevenLabs API | Voiceover for screen-capture and b-roll segments. |
| Composition | FFmpeg + ffprobe (`@ffmpeg-installer/ffmpeg`, `@ffprobe-installer/ffprobe`, `fluent-ffmpeg`) | Concatenation, audio mux, title cards, caption timing. Static binaries — no system FFmpeg or ffprobe install needed. |
| Delivery | Local copy to `~/Desktop` | Finished MP4 lands on your desktop. Override with `DESKTOP_DIR` if your Desktop lives elsewhere. |

## Setup

```bash
npm install
cp .env.example .env
# fill in API keys
```

Required keys to produce a video end-to-end:

- `ANTHROPIC_API_KEY` — https://console.anthropic.com/settings/keys
- `ELEVENLABS_API_KEY` — https://elevenlabs.io/app/settings/api-keys (needed for screen-capture / b-roll narration)

Optional:

- `SYNTHESIA_ENABLED=true` and `SYNTHESIA_API_KEY` — only if you want avatar scenes. A leftover key alone does not call Synthesia. API access is gated by Synthesia.
- `DESKTOP_DIR` — leave blank to use `~/Desktop`. Set if your Desktop lives elsewhere (e.g. OneDrive-synced: `~/OneDrive/Desktop`).

The pipeline checks ffmpeg, ffprobe, and the keys a run will need **before** paid API calls.

## Pipeline shape

```
outline.json
   │
   ▼  writeScript()        ┌─ Claude (claude-sonnet-4-6)
script.json ───────────────┤
   │                        └─ scenes: [{ kind: avatar | screen_capture | broll | title_card, narration, ... }]
   ▼  produceVideo()
   │
   ├─ avatar scenes        → Synthesia, only when explicitly enabled (create → poll → download)
   ├─ screen_capture/broll → ElevenLabs TTS + FFmpeg audio mux over your local MP4
   └─ title_card           → FFmpeg lavfi solid color + drawtext
   │
   ▼  concatSegments()     → normalize each clip to 1920x1080@30fps, then concat demuxer
   ▼  burnInCaptions()     → SRT from script narration, burned into MP4
final.mp4
   │
   ▼  saveToDesktop()      → copy MP4 to ~/Desktop (or DESKTOP_DIR)
```

## Usage

### Automated batch mode (recommended)

Drop outline JSONs into `inbox/` and run:

```bash
npm run batch
```

The batch processor:
- Walks every `*.json` in `inbox/`
- Computes a hash of each outline; **skips** any that already produced a `done` job in the ledger (idempotent — safe to re-run)
- Claims a hash before starting work, so `--concurrency` above 1 cannot start the same outline twice
- When Synthesia is enabled, records a run with watermarked avatar scenes as `test`, not `done`, and names its file `..__TEST.mp4`. Set `SYNTHESIA_TEST_MODE=false` and run the batch again to make the real video
- Reuses `work/<jobId>/script.json` when it already exists, so you can hand-edit `assetPath` values and re-run
- Fails a job before rendering if a screen-capture/b-roll scene is missing its asset, or if an avatar scene is present while Synthesia is off
- Generates the script, renders all segments, burns in captions, concatenates, and copies the final MP4 to your Desktop
- Records every attempt in `work/ledger.json` (status, timestamps, desktop path, error if any)
- Exits with code 2 if any job failed

Optional flags: `--concurrency N` (positive integer; invalid values are rejected), `--no-captions`, `--no-desktop`, `--inbox <dir>`.

Inspect what's been produced:

```bash
npm run ledger
```

### Single-shot commands

```bash
# Script only (no rendering, no API cost for video providers)
npm run script -- examples/sample-outline.json --out work/script.json

# Full produce with captions, copied to your Desktop
npm run produce -- examples/sample-outline.json

# Produce from a hand-edited script
npm run produce -- examples/sample-outline.json --script work/script.json --job crm-onboarding

# Standalone TTS
npm run narrate -- "Welcome to the CRM tutorial." --out work/intro.mp3

# Copy any finished MP4 to your Desktop
npm run save -- output/some-video.mp4
```

`--job` accepts only letters, digits, hyphen, and underscore.

### Captions

Captions are generated from the script (per-scene narration) and burned in by default.
Disable with `--no-captions`. The pipeline writes a sidecar `.srt` to `work/<jobId>/`.
Scene durations come from the bundled ffprobe binary.

### Screen-capture / b-roll scenes

For `screen_capture` and `broll` scenes, the script must include an `assetPath`
pointing to a local MP4. Workflow: run `npm run script` first, hand-edit the
generated script to add `assetPath`, then:

```bash
npm run produce -- examples/sample-outline.json --script work/script.json --job my-job
```

Batch jobs reuse `work/<jobId>/script.json` on the next run, so the same edit works there.

With Synthesia off (the default), the scriptwriter is instructed not to emit avatar scenes.

## Tests

```bash
npm test
```

Unit tests cover script parsing, ledger claims, caption SRT building, batch skip/concurrency logic, and prerequisite checks. They do not call paid APIs.

## Cost ballpark (3-minute video)

- Claude script: ~$0.02
- Synthesia avatar (2 min, non-test, only if enabled): one credit/minute, ~$0.50–$2 depending on plan
- ElevenLabs TTS (1 min): ~$0.05 on the Creator plan
- Total: well under $5/video at typical training-content lengths.

If you enable Synthesia, set `SYNTHESIA_TEST_MODE=true` while iterating — test renders are watermarked but don't consume credits.

## Next things you might add

- Background music bed (mix at -22 LUFS under narration).
- Brand intro/outro bumpers as fixed clips concatenated in `pipeline.ts`.
- Folder watcher on `inbox/` so new outlines auto-trigger `batch`.
- Replace `fluent-ffmpeg` (deprecated upstream) with direct `execFile` calls.

## Note on remote sessions

If you run this from a cloud sandbox (e.g. Claude Code on the web), `~/Desktop`
inside the container does not sync to your laptop. Either:

- Run the pipeline locally on your laptop (recommended for "on my desktop")
- Or, after a sandbox run, pull `output/` back to your machine via `git`/`scp`
