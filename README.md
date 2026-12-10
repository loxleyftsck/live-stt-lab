# Live STT Lab

A browser workbench for comparing live speech-to-text systems. Live A/B sends one microphone stream to two adapters so you can see where their captions differ and how quickly each returns text.

[Open the portfolio demo](https://live-stt-lab-demo.loxley-capit-7259.chatgpt.site/?demo=1) · [Watch the 23-second trailer](docs/live-stt-lab-trailer.mp4)

Anyone with the demo link can try Live A/B without signing in. Select **Play sample** to try the two browser-local mock adapters with example captions and simulated timings. Playback needs no microphone permission and opens no STT connections.

![Live A/B showing per-adapter latency, final captions, and the highlighted difference between desk and deck](docs/screenshots/live-ab.png)

*UI walkthrough with local mock adapters and sample captions. The latency values illustrate the interface.*

## What you can do

| Mode | Workflow |
| --- | --- |
| **Single Stream** | Capture a transcript with Browser Web Speech or a connected adapter. Review interim and final captions, then export the transcript as TXT or JSON. |
| **Live A/B** | Send identical audio frames to two adapters. Compare captions, word differences, and first-caption and finalization latency. |
| **Saved A/B** | Paste two transcripts to highlight differences. Add a reference transcript to calculate word error rate (WER) and character error rate (CER) in the browser. |

## Quick start

Use Node.js **20.19+ on the 20.x branch**, or **22.12+**.

```sh
git clone https://github.com/loxleyftsck/live-stt-lab.git
cd live-stt-lab
npm ci
npm run dev
```

Open the localhost URL printed by Vite. **Saved A/B** works with pasted text right away. **Single Stream** can use Web Speech in a supported browser. For microphone access, open the app on localhost or HTTPS.

Run `npm run build` to create the static bundle in `dist/`. Use `npm run preview` to check that build locally.

To open the mock demo during development, append `?demo=1` to the local URL. Run `npm run build:demo` to build the static portfolio version with demo mode enabled by default.

### Try Saved A/B

Paste **The blue notebook is on the desk.** as the reference and Model A transcript. For Model B, replace **desk** with **deck**, then select **Compare transcripts**.

![Saved A/B showing pasted example transcripts with WER and CER scores](docs/screenshots/saved-ab.png)

*The screenshot adds a second sample sentence. The scores are calculated from the example text.*

## How Live A/B works

```mermaid
flowchart LR
    Mic[One microphone] --> Capture[AudioWorklet]
    Capture -->|Same PCM frames| A[Adapter A]
    Capture -->|Same PCM frames| B[Adapter B]
    A -->|Caption events| Compare[Live comparison]
    B -->|Caption events| Compare
    Compare --> Review[Final transcripts and word differences]
```

1. Select **Live A/B**, choose **Model A** and **Model B**, and pick a language supported by both adapters.
2. Click **Start mic**. After both adapters are ready, the AudioWorklet sends the same mono 16 kHz PCM16 frames over both WebSockets.
3. Watch interim captions and segment-level differences. The UI measures when the browser receives the first caption and the final result relative to speech events, including delivery delays.
4. Click **Stop mic** to release the microphone. The app waits for both adapters to finish and keeps the final conversation and word differences on screen.

After a Live A/B session, **Segment latency** shows the median (P50), nearest-rank P90, and number of measured segments per adapter for first captions and finalization. Missing timings are excluded. Sample playback uses simulated timings.

In **Saved A/B**, enter a reference and an optional word or phrase to compare occurrence counts. Each model shows missing and extra occurrences relative to the reference, using the same case and punctuation normalization as WER. Counts compare totals within each transcript.

### Connect your own adapters

For local development, add the following to an ignored `.env.local` file. The example URLs represent two adapters you run separately.

```dotenv
STT_ADAPTER_A_URL=http://127.0.0.1:9001
STT_ADAPTER_B_URL=http://127.0.0.1:9002
```

The Vite proxy forwards requests to the matching target without changing the path. For a static deployment, route both API paths through the app's origin.

| Endpoint or event | Adapter contract |
| --- | --- |
| `GET /api/adapter-a/health` | Return `{"ready":true,"device":"cpu"}` or use `"cuda"` for a GPU. Optionally return `precision`, `hostname`, and `languages` such as `["id-ID","en-US","auto"]`. |
| `WS /api/adapter-a/stream` | Receive a language message such as `{"language":"en-US"}` and reply `{"type":"ready"}`. Then receive binary, little-endian PCM16 frames of 1,280 samples. |
| Caption events | Send `speech_start`, `speech_end`, `interim`, and `final` events with a positive integer `segment`. Interim and final events carry `text` and may include a detected `language`. |
| Stop and errors | On `{"type":"stop"}`, flush final captions and send `{"type":"done"}`. For a failure, send `{"type":"error","message":"…"}`. |

Adapter B uses the same contract under `/api/adapter-b`. Use consistent segment IDs and boundaries so the two columns align.

## Stack

**React · TypeScript · Vite · Tailwind CSS · Web Audio API · WebSockets**
