# Live STT Lab

A browser workbench for live captions, side-by-side speech recognition, and transcript accuracy checks. Built with React, TypeScript, Vite, and the Web Audio API.

## Run locally

```sh
npm ci
npm run dev
```

Open the localhost URL printed by Vite. Use a browser that supports Web Speech for **Single Stream** without an adapter. **Saved A/B** works offline in the browser. Paste two transcripts to compare their words and add a corrected reference to score word and character error rates.

Run `npm run build` for a static production bundle. Microphone capture requires localhost or HTTPS.

## Connect Live A/B

The browser captures one microphone stream and sends the same frames to both adapters. It shows interim captions, final transcripts, word differences, and latency per adapter. To enable the optional Vite proxy, set `STT_ADAPTER_A_URL` and `STT_ADAPTER_B_URL` in your local environment. Each target must serve its matching path, `/api/adapter-a` or `/api/adapter-b`. For production, route both paths through the same origin as the app.

| Request | Contract |
|---|---|
| `GET /api/adapter-a/health` | Return JSON with `ready: true` and `device: "cpu"` or `"cuda"`. Optional fields include `precision`, `hostname`, and `languages` with supported modes such as `["id-ID", "en-US", "auto"]`. Omit `languages` for the default manual modes. |
| `WS /api/adapter-a/stream` | Accept an initial JSON message such as `{"language":"id-ID"}` and reply `{"type":"ready"}`. Receive binary mono 16 kHz PCM16 little-endian frames of 1,280 samples. |
| Caption events | Send `speech_start`, `speech_end`, `interim`, and `final` JSON events with a positive integer `segment`. Caption events include `text` and may include a detected `language`. |
| Stop and errors | On `{"type":"stop"}`, flush final captions and send `{"type":"done"}`. Send `{"type":"error","message":"…"}` on failure. |

Adapter B uses the same contract under `/api/adapter-b`. Use consistent segmentation across adapters for aligned word differences and comparable latencies. The live timings are based on the speech boundary and caption events received by the browser, so they include delivery delays.
