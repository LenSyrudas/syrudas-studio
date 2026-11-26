# Syrudas

Syrudas is a Windows desktop broadcast compositor with hardware-only H.264 encoding through NVIDIA NVENC, AMD AMF, and Intel Quick Sync. The Electron application combines the program canvas and mixed audio, performs one master H.264/AAC encode, and fans it out to multiple RTMP or RTMPS destinations. Native recording uses an independent hardware encoder session.

Beyond the main 16:9 program, Syrudas runs an **Aitum-style vertical track**: an independent 9:16 portrait canvas with its own scene collection, hardware encoder session, and RTMP destinations for TikTok, Shorts, and Reels — live alongside the main broadcast. **Automation rules** (trigger → conditions → actions) automate scene switches, layer visibility, audio, recording, and streaming on events like going live, timers, chat keywords, and output recovery.

The React interface can also run in a current Chromium browser for scene editing and browser-local recording. Browser-local recording is a separate browser codec fallback, not the native hardware encoder. Native capture, vertical streaming, platform connections, instant-replay export, portable file dialogs, and the authenticated remote require the Windows application.

## Automatic hardware encoding

**Auto** probes all three vendor encoders with short test encodes and selects the first working option in this order: **NVIDIA NVENC → AMD AMF → Intel Quick Sync**. Manual vendor selections remain available for diagnostics when their probes pass. If no supported encoder works, native streaming and recording stop with a clear error; they never silently fall back to software encoding.

GPU detection also applies **per destination**: each output's custom encoder can pin a specific vendor (or stay on Auto), and every encode session probes the GPU independently — so a mixed-vendor setup can dedicate sessions deliberately.

FFmpeg provides the interface to the vendor hardware and drivers. Hardware session limits, driver support, device capability, thermals, memory, codec licensing, platform ingest rules, and account restrictions still apply.

- **Migration:** legacy `cpu` and `emit-gpu` selections in saved settings and imported projects become Auto.
- **Rate control:** native video output uses CBR.
- **Stream codec:** H.264 everywhere by default; YouTube automatically gets the best codec the GPU probed capable of — AV1 first, then HEVC — over Enhanced RTMP (both earn ~30%+ lower bitrates and unlock HDR; AV1 hardware encoding needs RTX 40-series / RX 7000-series / Intel Arc or newer). Twitch, Kick, Facebook, and LinkedIn remain H.264-only. Each destination's output settings can force H.264, HEVC, or AV1; preflight blocks a codec the platform cannot ingest.
- **Quality presets:** Quality, Balanced, and Low latency map to vendor-specific presets.
- **Keyframes:** selectable 1, 2, or 4 second GOP across native outputs.
- **Compatibility:** H.264 High, HEVC Main, or AV1, AAC 48 kHz stereo, RTMP/RTMPS; optional video-only output.
- **Resolution:** up to 3840×2160 at 30 or 60 fps, with H.264 Level 5.2 when macroblock throughput requires it. Actual performance is device-dependent.

## Run and build

```bash
npm install
npm run dev:native
```

### First run: Quick setup

On first launch the **Quick setup** wizard opens automatically (reopen it any time via the ✦ button in the top bar). In four short steps it connects a camera and microphone, lets you pick YouTube, Twitch, Kick, or a custom RTMP service with plain-language guidance on where to find the stream key, applies the platform's recommended video settings automatically, and finishes with a readiness checklist — camera, microphone, destination, stream key, and encoder compatibility — so new streamers know they are actually ready before pressing Multistream. Every step is skippable; keys stay in memory only.

A separate **guided tour** (🎓 button in the top bar, or the link on the wizard's welcome step) walks the interface itself: twelve spotlight steps that highlight the real top bar, scene/source panels, canvas, mixer, and output controls with a short explanation of each. Steps whose panel is currently hidden are skipped automatically; Esc exits at any point.

For the browser editor:

```bash
npm run dev
```

Build the unsigned portable Windows x64 executable:

```bash
npm run dist
```

Build the desktop installer (Start Menu entry, desktop shortcut, uninstaller, custom install location):

```bash
npm run dist:installer
```

`npm run dist:all` builds both. The outputs are `Syrudas-<version>-Windows.exe` (portable) and `Syrudas-<version>-Setup.exe` (NSIS installer), written to the directory set by `build.directories.output` in `package.json` (bumped per release, e.g. `release-1.11.0/`); the current verified copies live in `release-1.11.0-final/`. FFmpeg is bundled; a separate FFmpeg installation is not required. A supported NVIDIA, AMD, or Intel GPU and a working vendor driver are required for native encoding. `win-unpacked/Syrudas.exe` inside the output directory is the unpacked build. `scripts/launch-packaged.cmd` clears inherited Electron environment variables before launching the unpacked executable. If a running Syrudas instance locks the output folder, append an alternate target, e.g. `node scripts/package.mjs --win nsis --out release-installer`.

**Custom FFmpeg:** set the `SYRUDAS_FFMPEG_PATH` environment variable to a full path of an FFmpeg executable before launching Syrudas to replace the bundled binary. This is required for Twitch Enhanced Broadcasting (the bundled FFmpeg 6.1 predates the Enhanced-RTMP multitrack muxer added in FFmpeg 7.1) and otherwise entirely optional.

## Vertical track (9:16)

An Aitum Vertical-style second canvas for portrait platforms:

- Switch between the **16:9** and **9:16** tracks from the workspace toolbar. Each track has its own scene collection, active scene, and layer editing.
- The vertical canvas renders at 1080×1920 logical space and encodes at 720×1280 up to 2160×3840 (30/60 fps) through its **own independent hardware encoder session** — the main program output is never touched.
- Destinations are assigned to a canvas in each output's settings (**Canvas track**: Main 16:9, Vertical 9:16, or **Both**). TikTok LIVE defaults to vertical. Vertical destinations follow their own compatibility rules and do not constrain the main encoder.
- **Both canvases at once:** a destination set to *Both* goes live on the horizontal and vertical tracks simultaneously — the main Go live starts the vertical track alongside, and stopping ends both. Each orientation uses its own canvas, encoder session, and mix; the horizontal side honors that destination's encoder override, custom audio mix, and Enhanced Broadcasting, while the vertical side uses the 9:16 track's own settings. Most platforms allow one active ingest per stream key, so both orientations to the same platform may require a second key issued by that platform.
- Vertical streaming has the same transport guarantees as the main track: per-destination copy-only workers, automatic reconnect with exponential backoff, and live health in the Outputs panel.
- Shared sources (camera, display, media) can be placed on both canvases; chat and alert layers render identically on each.
- Vertical scenes persist locally and are included in portable project exports.

## Editing scenes and sources

- **Scenes:** double-click a scene name to rename it in place. Hover any scene for actions: move up/down, duplicate, and delete (the last remaining scene is always kept). All of this works identically on the 16:9 and 9:16 tracks; main-track edits are undoable with Ctrl+Z.
- **Sources:** double-click a source name in the Sources tab to rename it. Connected sources show one-click **Add to scene**, **Replace** (swap the device or media file without rebuilding layers), and **Disconnect / Remove**.
- **Layer source assignment:** select a camera or display layer and use the **Source** section in the Design tab to swap which connected device fills it — or connect a new one without leaving the scene.

## Automation rules

An Aitum Rules-style engine under the **Rules** tab automates the studio locally:

- **Triggers:** stream goes live / stops, recording starts / stops, scene changes (any scene or a specific one), every N seconds, at a time of day, a chat message contains a keyword, an output goes offline or recovers.
- **Conditions (all must pass):** scene is / is not, streaming / recording is on / off, source muted is on / off.
- **Actions (run in order):** switch scene on either canvas, show / hide / toggle a layer, mute / unmute / set source volume, start / stop recording, go live / stop the stream, wait, show a notification.
- Safety: a per-rule cooldown (minimum 2 seconds), one run per minute for time-of-day rules, and an 8-deep chain guard prevent automation loops.
- Rules persist locally and travel with portable project exports. Rules never receive stream keys.

## Remote API

The authenticated loopback remote binds only to `127.0.0.1` on an ephemeral port with a per-start bearer token. The v2 surface is designed against the recurring complaints about the OBS WebSocket and Streamlabs APIs:

- **Stable error codes everywhere.** Every failure — HTTP-level or studio-level — returns `{ ok: false, error, code, hint? }`. Codes include `unauthorized`, `invalid_json`, `unsupported_command`, `method_not_allowed`, `not_found`, `body_too_large`, `empty_batch`, `rate_limited`, and studio codes like `already_running`, `not_running`, `scene_not_found`, `source_not_found`, `layer_not_found`, `invalid_volume`, `start_failed`, `stop_failed`, `finalize_failed`. Common codes carry a `hint` telling the caller how to fix the problem. No prose-only errors to parse.
- **Transparent rate limiting.** `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` headers ride every authenticated response; 429s include `Retry-After`. The budget is 120 requests/minute per client — documented, not opaque.
- **Self-describing.** `GET /api/v1` returns the discovery document: version, every endpoint, every command, every event type, and the rate-limit contract. `GET /api/v1/ping` is an unauthenticated reachability probe that reveals nothing but liveness.
- **No polling required.** `GET /api/v1/events` is a Server-Sent Events stream with a `retry` directive and heartbeats. `?events=scene.changed,stream.started` filters per connection (no firehose), and `?stats=N` (1–10 s) pushes periodic stats on the same stream. Browsers pass the token as `?token=` because EventSource cannot set headers.
- **Request correlation.** Any command body may include `requestId`, echoed back verbatim in its response and in per-command batch results.
- **State-complete mutations.** `scenes/select` returns the full resulting scene list; `audio/mute`, `audio/volume`, and `layers/visibility` return the resulting state — no follow-up fetch, no racing events.
- **Ordered batches.** `POST /api/v1/batch` runs up to 32 commands in order, returns per-command results with codes and requestIds, reports `executed` vs `attempted`, and honors `stopOnError` (default true).

Endpoints: `GET /api/v1/status`, `GET /api/v1/stats`, `GET /api/v1/scenes`, `POST /api/v1/scenes/select` (with `canvas: "main" | "vertical"`), `GET /api/v1/audio`, `POST /api/v1/audio/mute`, `POST /api/v1/audio/volume`, `POST /api/v1/audio/buses` (per-source main/vertical mix assignment; a source must feed at least one bus — use mute to silence it), `POST /api/v1/stream/start|stop`, `POST /api/v1/record/start|stop`, `POST /api/v1/transition/take`, `POST /api/v1/layers/visibility`, `POST /api/v1/batch`, plus the legacy `POST /api/v1/command`. Events: `stream.started`, `stream.stopped`, `record.started`, `record.stopped`, `scene.changed`, `destination.offline`, `destination.recovered`, `stats`.

Stream keys are never exposed on any endpoint.

### Quickstart

The fastest path needs no code at all: enable the remote in **Production workspace → Remote**, then click **Open web remote** (or **Copy connect link** into any browser on this computer). The connect link carries the token in the URL fragment — the web remote reads it, scrubs it from the address bar, and connects itself. The page gives you scene switching on both canvases, Go live / Record / Take, per-source mute and volume, live stats over SSE, and an event log.

For scripts, every discovery response includes copy-paste curl examples:

```bash
TOKEN="<session token from the Remote tab>"
URL="http://127.0.0.1:<port from the Remote tab>"

curl -H "Authorization: Bearer $TOKEN" "$URL/api/v1"                 # discovery: endpoints, commands, events, examples
curl -H "Authorization: Bearer $TOKEN" "$URL/api/v1/status"          # studio state
curl -X POST -H "Authorization: Bearer $TOKEN" "$URL/api/v1/stream/start"
curl -N "$URL/api/v1/events?token=$TOKEN&events=stream.started,scene.changed&stats=2"
```

## Production workflow

- Scene creation and duplication; camera, selectable display/window, hook-based **game capture**, image, text, chat, countdown, shape, media, alert, and HTTPS browser layers.
- **Theme packs:** five coordinated overlay collections (Original, Midnight Neon, Crimson Arena, Daylight, Synthwave) install matched scenes in one undoable step from the Design tab.
- Sandboxed browser sources are captured offscreen and composited into the actual encoded canvas; they are not merely preview overlays.
- Direct selection, dragging, resizing, rotation, opacity, alignment, ordering, visibility, locking, cropping, color adjustment, blur, and chroma key — with one-click green, blue, and magenta screen presets plus a custom key color and similarity control.
- Cut/fade switching, Studio Mode with preview/program and Take, safe-area guides, fullscreen output, and configurable global hotkeys.
- Microphone and display-audio mixing, monitoring, per-source volume/mute, noise/echo/AGC processing, gate, compressor, EQ, and limiter controls. **Per-app audio capture:** individual Windows applications (a game, Discord, a music player) can be captured as their own mixer sources independent of the desktop mix. **Aitum-style audio splitting:** every source independently feeds the main 16:9 program bus, the vertical 9:16 bus, both, or neither — the vertical track's encoder session receives its own mix. Bus assignments persist in projects.
- **Per-platform audio mixes:** any main-track destination can override its audio in its output settings — a platform master volume plus per-source silencing (mute music on Twitch while YouTube keeps it). Destinations with distinct mixes get their own encode session (within the four-session limit); identical mixes share one. Changes apply live while streaming, and mixes persist in projects and output presets. Vertical-track destinations share the 9:16 mix.
- Native MKV, FLV, or MP4 recording with an independent hardware encoder session and separate resolution, frame-rate, and bitrate settings. MKV is recommended for crash resilience; MP4 finalization depends on a clean stop.
- Clean Stop requests encoder termination before waiting for a blocked frame-delivery queue. Recording completion is reported only after native finalization; write, missing-parent, encoder, and finalization failures surface as errors rather than successful files.
- Rolling instant replay preserves WebM initialization data, remuxes timestamps, and exports a keyframe-aligned trailing interval through FFmpeg. Browser-only replay export is intentionally unavailable; the Windows app is required.
- Local recording library with native reveal-in-folder. Native recordings stay at their chosen paths and the library tracks the current app session. Browser recordings are WebM, or MP4 where supported, held in memory for that browser session and must be downloaded to keep.
- Live diagnostics for the actual encoder, hardware state, frame count, FPS, bitrate, processing speed, and destination health.

## Outputs and recovery

The Outputs panel ships presets for **eleven platforms** — YouTube, Twitch, Kick, TikTok LIVE, Facebook, LinkedIn Live, X (Twitter), Trovo, Rumble, Vimeo, and Mixcloud — plus custom RTMP/RTMPS destinations. YouTube, Twitch, Kick, TikTok, and Facebook have known ingest URLs built in; LinkedIn, X, Trovo, Rumble, Vimeo, and Mixcloud issue a per-account or per-event server URL in their own dashboards, so their presets start disabled with an empty URL — paste the URL from the platform into the output settings, then enable. Go-live preflight blocks any enabled destination that is missing its server URL and says exactly which one.

Configured compatibility profiles cover YouTube, Twitch, Kick, Facebook, and LinkedIn:

- **YouTube:** 1080p60, 17 Mbps, CBR, two-second keyframes, AAC 128 kbps.
- **Twitch:** 1080p60, 6 Mbps, CBR, two-second keyframes, AAC 160 kbps.
- **Kick:** 1080p60, 8 Mbps, CBR, two-second keyframes, AAC 192 kbps stereo.
- **Facebook:** 1080p30, 6 Mbps, CBR, two-second keyframes, AAC 128 kbps, RTMPS only.
- **LinkedIn:** 720p30, 3.5 Mbps, CBR, two-second keyframes, AAC 128 kbps.

Profiles also match custom destinations by server hostname — a hand-added `facebook.com` or `twitch.tv` endpoint gets the same preflight checks as the built-in preset.

By default one master encode feeds every enabled destination. **Per-platform encoders:** any destination can define a custom encoder (resolution, frame rate, video/audio bitrate, GPU vendor, stream codec) in its output settings. Codec `auto` follows each platform's preference — AV1, then HEVC, for YouTube when the GPU probes capable, H.264 elsewhere — so a YouTube AV1 session and a Facebook H.264 session can run side by side. Destinations with identical effective settings share one native encode session; each distinct settings set spawns its own hardware encode — so YouTube can run 1080p60 at 17 Mbps while Twitch runs 720p30 at 6 Mbps from the same canvas. Portrait resolutions are available to destinations routed to the vertical track. At most four parallel encode sessions are supported (GPU vendors cap concurrent hardware sessions; recording and the vertical track may each hold one). **Apply shared compatibility profile** selects the strictest limits among the enabled platforms rather than creating separate encodes. Without it, every destination's session auto-adjusts to its platform's limits (bitrate, frame rate, resolution, audio, 2s CBR keyframes) — the master encoder can stay hot and each platform gets its own conforming encode, with the adjustments listed in preflight. Only a forced codec the platform cannot ingest blocks Go live. Custom RTMP destinations use a balanced 1080p60, 8 Mbps CBR target without platform-specific restrictions.

**Output presets** (Outputs panel → Save current) capture the entire output setup — encoder defaults, per-platform canvas routing, custom encoders, GPU vendor choices, and Enhanced Broadcasting — under a name, so every user can keep several complete setups and switch in one click. Presets persist locally and travel inside portable project exports; stream keys never do.

**Twitch Enhanced Broadcasting (optional):** a toggle on the Twitch destination publishes a client-side quality ladder (the source encode plus 720p and 480p rungs) as one Enhanced-RTMP multitrack connection, so viewers get quality options without waiting for Twitch transcoding. Requirements, all checked before Go live: FFmpeg 7.1+ (set `SYRUDAS_FFMPEG_PATH`; the capability is probed at startup and the toggle explains when it is unavailable), a Twitch account where Enhanced Broadcasting is enabled, and enough upload bandwidth — the readiness meter counts the full ladder. Enhanced Broadcasting sessions publish a single multitrack connection, so per-destination reconnect does not apply; stop and go live again to reconnect. Twitch-side eligibility and rollout remain Twitch's decision — Syrudas prepares and publishes the ladder but cannot enroll an account.

Each destination has an independent copy-only FLV worker, a 16 MiB pending-write limit, and a 10-second RTMP read/write timeout. A slow or disconnected destination does not apply backpressure to healthy outputs. Automatic reconnect starts at 2 seconds, increases exponentially, and caps at 30 seconds. Recovery starts at a buffered keyframe with PAT/PMT and cached SPS/PPS headers when required.

Recovery history records actual retries, recovery, measured downtime, and unresolved downtime for each destination. The six most recent sessions stay in this device's local storage. Stream keys are excluded.

These profiles are compatibility targets, not proof of account eligibility or successful publication. No real YouTube, Twitch, Kick, TikTok LIVE, or other platform publication is claimed from local integration tests.

## Platform connections

The Platform panel supports real Twitch IRC chat and YouTube live chat (Data API polling), with both feeds merged into one chat view and canvas widget. Twitch subs, cheers, and raids arrive via chat; YouTube Super Chats and memberships map to the same alert stream. **Follower alerts** use Twitch EventSub over its WebSocket transport — no public callback URL required. Twitch title & category updates use the authenticated Helix API when valid user credentials are supplied. No chat messages, followers, donations, or publication results are simulated.

Kick, Facebook, LinkedIn, X, Trovo, Rumble, Vimeo, and Mixcloud RTMP outputs are supported, but their account APIs are not configured. Enter their current ingest endpoint and session stream key explicitly. Real platform credentials and real publication remain account- and network-dependent tests.

## Virtual camera

The **Virtual cam** top-bar button mirrors the program canvas into the Syrudas Virtual Camera device via a libobs helper process (built on unmodified OBS win-dshow binaries, GPLv2; the device self-registers as "OBS Virtual Camera" and is rebranded to "Syrudas Virtual Camera" during install), so meeting apps — Meet, Teams, Discord, Zoom — can use the produced broadcast as a webcam. Frames travel as raw RGBA over a named pipe; the output is a fixed 720p30 feed. The device registers once with an elevated prompt and can be uninstalled from the same flow.

## Projects, migration, and extensions

- Portable Syrudas project JSON includes main scenes, vertical scenes, automation rules, output presets, layers, and supported embedded images/media. Credentials are not exported.
- OBS scene-collection JSON is converted into editable layers with an import/migration report; game capture sources map to the native game-capture layer with their target executable. Capture devices must be reconnected; unsupported third-party plugins and scripts require manual recreation. OBS binary plugins are not compatible.
- Declarative extension manifests can add validated text, shape, timer, and sandboxed browser widgets. Extensions cannot execute arbitrary JavaScript, access Node, read arbitrary files, or retrieve stream keys. Installing a manifest registers it; enable it per scene.
- The authenticated localhost remote binds only to `127.0.0.1` on an ephemeral port. Its session token rotates on every start and is not persisted. Reveal or copy it from the Remote tab. See **Remote API** above for the v2 surface; stream keys are never exposed.

## Verification

```bash
npm run lint
npm run build
node --test tests/encoders.test.mjs tests/programRecorder.test.mjs tests/nativeShutdown.test.mjs tests/project.test.ts tests/rules.test.ts tests/vertical.test.mjs
npm run test:recovery
npm run test:native
npm run test:production
```

`test:production` covers encoder priority, legacy migration, unavailable-hardware errors, CBR arguments, project validation/native file transfer, remote command validation, sandboxed browser-source compositing, and keyframe-aligned replay export. Focused commands are also available:

```bash
npm run test:recording
npm run test:replay
node native/test-projects.mjs
node native/test-remote.mjs
node native/test-browser-sources.mjs
```

The native encoder suite uses `SYRUDAS_ENCODER_TEST=1` to enable local `file://` outputs only in the test process. It probes all three vendor encoders (H.264, HEVC, and AV1 capability each), verifies automatic selection and hardware telemetry, creates and strictly decodes simultaneous H.264/AAC outputs plus a dedicated HEVC encode when the GPU supports it, checks clean stops and video-only output, and covers unavailable hardware, the HEVC capability guard, destination-injection rejection, offline behavior, and stream-key redaction. The recording suites strictly decode MKV, FLV, and MP4 files, verify simultaneous recording and streaming, and exercise a 1080p60, 24 Mbps, no-audio MKV recording to cover high-bitrate replay buffering and finalization.

The recovery suite starts two local RTMP listeners, forcibly disconnects one destination, verifies that the healthy worker remains live, waits for automatic recovery, tests manual reconnect, and strictly decodes the retained recordings with FFmpeg `-xerror`.

The rules suite covers trigger matching, condition gating, cooldowns, and import validation with dead-reference cleanup. The vertical suite covers portrait resolution acceptance and rejection. The remote suite covers loopback authentication, the REST routes, error-envelope codes, batch ordering and stop-on-error, SSE event delivery, and the per-client rate limit. On the verification PC, a portrait 1080×1920 hardware encode (`qa-artifacts/test-vertical-encode.mjs`) produced a strictly decodable FLV through NVENC.

On the verification PC, an RTX 3090 Ti passed the NVENC probe (H.264 and HEVC; AV1 correctly reported unavailable — AV1 NVENC needs RTX 40-series or newer) and Auto selected NVIDIA NVENC. A real HEVC NVENC encode was produced and verified as `hevc (Main)` inside an enhanced FLV container, and an AV1 software encode verified `av1 (Main)` muxing for the container path. AMD AMF and Intel Quick Sync correctly reported unavailable. Two simultaneous H.264/AAC FLV outputs, video-only output, native MKV/FLV/MP4 recordings, and simultaneous recording/streaming passed strict decoding. AMD and Intel selection logic is unit-tested, but their physical encoders have not been exercised on this PC.

Sleep/wake, physical device removal, GPU reset, true disk-full behavior, crash recovery, and every hardware/driver combination have not been exercised. Missing-parent output failure is not equivalent to disk-full testing. The Enhanced Broadcasting multitrack muxer path is unit-tested at the argument level and capability-gated, but it has not been exercised against Twitch ingest — it requires an FFmpeg 7.1+ binary and an enrolled Twitch account, neither of which was available on the verification PC.

## Storage, security, and distribution

Scenes, encoder preferences, output endpoints, extensions, and recent recovery sessions are stored locally. Stream keys remain only in renderer memory, are sent directly to the isolated native process when starting, are redacted from native status messages, are cleared after a user-initiated stop, and are never written to project storage. The renderer has no Node integration, uses context isolation and a sandboxed preload, and denies new-window requests.

The portable executable is not code-signed, so Windows may show Smart App Control or SmartScreen warnings. It has no automatic updater. Current limitations also include Windows-only native packaging, no OBS binary-plugin compatibility, and no complete OBS/Streamlabs feature-parity claim.

The bundled FFmpeg build and its included libraries are subject to their license texts, including GNU GPL version 3. Review `CREDITS.md` and the bundled licenses before redistribution. Public distribution requires appropriate GPL source/offer compliance; the required written source offer ships in `THIRD-PARTY-NOTICES.md`, which is included in every packaged build. Syrudas itself is proprietary; see `LICENSE`.

## Structure

- `src/App.tsx` — studio interface, canvas track switching, transitions, output settings, remote commands, and production state.
- `src/hardwareEncoding.ts` — hardware Auto and CBR preference normalization.
- `src/components/StudioCanvas.tsx` — live compositor and layer editing for landscape and portrait canvases.
- `src/hooks/useStudio.ts` — main-canvas scenes, devices, audio mixing, history, and project state.
- `src/hooks/useVerticalStudio.ts` — vertical 9:16 scene collection, portrait defaults, and layer ops.
- `src/hooks/useVerticalStreaming.ts` — independent vertical hardware encode and transport.
- `src/hooks/useNativeStreaming.ts` — ordered native frame delivery and stream recovery.
- `src/hooks/useProductionRecording.ts` — independent native/browser recording and rolling replay.
- `src/rules.ts` — automation rule schema, trigger/condition evaluation, and validation.
- `src/hooks/useRules.ts` — rule engine: dispatch, cooldowns, interval/time ticking, loop guards.
- `src/components/RulesPanel.tsx` — rule list and trigger/condition/action editor.
- `src/lib/nativeShutdown.ts` — native-stop and delivery-queue shutdown ordering.
- `src/hooks/useProjectManager.ts` — portable projects (scenes, vertical scenes, rules), OBS/extension import, and remote session state.
- `src/hooks/useBrowserSources.ts` — native browser-source lifecycle and frame compositing.
- `src/components/PlatformPanel.tsx` — authenticated platform connections and channel metadata.
- `native/main.mjs` — isolated Electron shell, permissions, native dialogs, IPC validation, and the vertical encoder session.
- `native/preload.cjs` — minimal context-isolated renderer bridge.
- `native/encoders.mjs` — vendor probes, automatic priority, and hardware arguments.
- `native/encoder.mjs` — hardware session selection, portrait/landscape validation, recording, and process lifecycle.
- `native/outputs.mjs` — independent destination workers, local-file probing, and keyframe-aware recovery.
- `native/replay.mjs` — two-pass replay normalization and trailing-interval export.
- `native/remote.mjs` — authenticated loopback remote: REST v2 routes, batch, SSE events, rate limiting.
- `native/http.mjs` — shared fetch timeouts, bounded retries, and Retry-After backoff for platform APIs.

See `CREDITS.md` for current dependencies and legacy source notices.
