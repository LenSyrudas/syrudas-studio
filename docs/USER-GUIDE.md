# Syrudas User Guide

A complete walkthrough of every feature in the Syrudas studio. Syrudas is a Windows broadcast app: it composes scenes from cameras, captures, and widgets, encodes them on your GPU, and sends the result to multiple streaming platforms at once.

---

## 1. First launch

1. Start `Syrudas.exe`. The **Quick setup** wizard opens automatically (reopen it any time with the ✦ **Quick setup** button in the top bar).
2. The wizard walks you through four steps:
   - **Camera** — pick your webcam or capture card.
   - **Microphone** — pick your mic.
   - **Destination** — YouTube, Twitch, Kick, or a custom RTMP service, with plain-language help on where to find the stream key.
   - **Readiness checklist** — confirms camera, mic, destination, stream key, and GPU encoder before you go live.
3. Every step is skippable. Stream keys are held in memory only — never saved to disk.
4. New to the layout? The wizard's welcome step links to the **guided tour** — a 60-second spotlight walkthrough that points at the real controls (scenes, layers, canvas, mixer, outputs) and explains each. Reopen it any time with the 🎓 button in the top bar; Esc leaves the tour at any point.

**Hardware requirement:** native encoding needs an NVIDIA (NVENC), AMD (AMF), or Intel (Quick Sync) GPU with working drivers. The app probes all three and picks the best automatically.

---

## 2. The workspace

| Area | What it does |
|---|---|
| Top bar | Project menu, Studio/Recordings tabs, Quick setup, Help, Guided tour, Record, Virtual cam, Multistream (Go live) |
| Left — Scenes | Your scene collection; double-click to rename, hover for reorder/duplicate/delete |
| Left — Sources | Connected devices and media; double-click to rename, one-click add to scene |
| Left — Layers | Layers in the active scene, in stacking order |
| Center — Canvas | The live program (what viewers get). Drag, resize, rotate layers directly |
| Bottom — Audio mixer | Per-source volume, mute, monitoring, filters |
| Right panel | Design / Encoder / Record / Platform / Outputs / Rules tabs |
| Toolbar above canvas | 16:9 ↔ 9:16 track switch, Studio Mode, safe areas, resolution |

---

## 3. Scenes and layers

### Scenes
- **Add:** the + button in the scene list. **Rename:** double-click the name. **Duplicate/reorder/delete:** hover a scene.
- **Undo:** Ctrl+Z (and Ctrl+Shift+Z / Ctrl+Y to redo) covers main-track edits.
- Scenes live on two independent tracks: the main **16:9** canvas and the **9:16** vertical canvas (see §10).

### Layer types

| Layer | Purpose |
|---|---|
| Camera | Webcam / capture card feed |
| Display / window | Screen or window capture |
| Game capture | Hooks a game's rendering directly (best performance) |
| Text | Headlines, tickers, labels |
| Image | Logos, overlays (PNG/JPG/WebP/SVG) |
| Shape | Colored bars, rules, backgrounds |
| Chat | Live Twitch/YouTube chat on the canvas |
| Countdown | "Starting soon" timers |
| Alerts | Follow/sub/cheer/raid popups |
| Browser | Sandboxed HTTPS overlays (e.g. StreamElements widgets) |
| Media | Looping local video/audio files |

### Editing a layer
Click a layer on the canvas (or in the Layers list). The **Design** tab gives you:
- Content (text, subtext, browser URL), alignment, size, colors
- Transform: position, size, rotation, opacity
- Effects (camera/screen/image/media/browser): crop, brightness, contrast, saturation, hue, blur, and **chroma key** with green/blue/magenta presets plus a custom color
- Layer actions in the header: hide/show, lock, reorder, duplicate, delete

To **swap which device feeds a camera/display layer**: select the layer → Design → Source → pick a connected device.

---

## 4. Sources and the audio mixer

The **Sources** tab lists every connected input. Each audio source has:
- Volume slider and mute
- **Monitoring** (hear it in your headphones)
- Filters: noise suppression, echo cancellation, auto gain, plus gate, compressor, 3-band EQ, and limiter
- **Bus routing:** every source independently feeds the main mix, the vertical mix, both, or neither

**Per-app audio:** add audio from a single application (e.g. just the game, not Discord) — Sources → add input → pick the running app. Windows per-process audio capture handles the rest.

**Per-platform audio mixes:** in a destination's output settings you can give one platform its own mix — e.g. mute music on Twitch (DMCA) while YouTube keeps it. Changes apply live while streaming.

---

## 5. Going live (Multistream)

1. Open the **Outputs** tab. Enable the platforms you want — presets exist for YouTube, Twitch, Kick, TikTok LIVE, Facebook, LinkedIn, X, Trovo, Rumble, Vimeo, and Mixcloud, plus custom RTMP/RTMPS.
2. Paste each platform's **stream key** (memory only, never saved). Some platforms (LinkedIn, X, etc.) also need the ingest URL from their dashboard.
3. Each destination can have its **own encoder settings**: resolution, fps, bitrate, GPU vendor, codec. Identical settings share one encode; different settings spin up separate hardware encodes (max 4 parallel sessions, GPU permitting).
   - Codec **auto** picks per platform: AV1 → HEVC for YouTube (Enhanced RTMP), H.264 everywhere else. Preflight blocks a codec the platform can't ingest.
4. Press **Multistream**. Preflight validates everything first and tells you exactly what to fix.
5. Each destination runs independently: a slow or dropped platform never drags down the others, and reconnects happen automatically (2 s → 30 s backoff). Health is shown per destination.

**Twitch Enhanced Broadcasting:** an optional toggle on the Twitch destination publishes a quality ladder (source + 720p + 480p) over one Enhanced-RTMP connection. Works out of the box with the bundled FFmpeg (8.0+ required; the bundled 9.1 qualifies). Requires a Twitch account where Enhanced Broadcasting is enabled.

**Output presets:** Outputs → *Save current* stores your whole output setup under a name for one-click switching between setups.

---

## 6. Recording and instant replay

The **Record** tab / top-bar **Record** button runs an independent hardware encode — streaming settings are untouched.

- Formats: **MKV** (recommended — crash-safe), FLV, MP4
- Separate resolution, fps, and bitrate from the stream
- Recording + streaming simultaneously is fully supported
- **Instant replay:** a rolling buffer; save the last N seconds at any time (keyframe-aligned export)
- The **Recordings** tab lists the session library with reveal-in-folder

---

## 7. Virtual camera

Press **Virtual cam** in the top bar to mirror the program canvas into the **Syrudas Virtual Camera** device — then pick "Syrudas Virtual Camera" as your camera in Meet, Teams, Discord, or Zoom.

- First use offers a one-time device install (Windows UAC prompt).
- Output is a fixed 1280×720 @ 30 fps feed — universally accepted by meeting apps.
- Everything on the canvas (scenes, chat, alerts, effects) is included.

---

## 8. Chat and alerts (Platform tab)

### Twitch chat
Enter channel, your Twitch login, and a user access token with the `chat:read` scope → **Connect read-only chat**. Messages flow into the chat panel and any chat layer on the canvas.

### YouTube chat
Paste an OAuth access token with the `youtube.readonly` scope. Leave **Video ID** empty to attach to your active broadcast, or enter a specific video ID. Super Chats and membership events come through as alerts.

Both chats merge into one feed with TW/YT badges. Tokens are session-only and never saved.

### Alerts
- Subs, cheers/bits, and raids arrive automatically with chat connections.
- **Follower alerts:** expand *Twitch follower alerts*, fill in your app Client ID and broadcaster ID (same fields as title & category), and enable. Uses Twitch EventSub over WebSocket — no public URL needed. Requires a token with `moderator:read:followers`.
- Alerts queue and play one at a time (6 s each) on any **Alerts** layer, color-coded by type.
- Twitch title & category can be updated from the app (token with `channel:manage:broadcast`).

---

## 9. Theme packs

Design tab → click empty canvas space to deselect → **Theme packs**. Five coordinated packs (Original, Midnight Neon, Crimson Arena, Daylight, Synthwave) install matched main / starting / chatting scenes including chat, camera, and alert widgets.

Applying a pack **replaces your current scenes** — Ctrl+Z brings them back.

---

## 10. Vertical track (9:16)

For TikTok, Shorts, and Reels alongside your main broadcast:

1. Switch the toolbar to **9:16**. You get an independent scene collection and canvas (1080×1920 logical).
2. In each destination's settings, set **Canvas track**: Main, Vertical, or **Both**.
3. Going live on a *Both* destination starts the vertical encode session in parallel — each orientation has its own encoder and audio mix.
4. Most platforms allow one ingest per stream key, so dual-orientation to the same platform may need a second key from the platform.

---

## 11. Studio Mode and transitions

- **Studio Mode** splits the stage into Preview and Program. Edit freely in preview; press **Take** to swap to program.
- Transitions: **Cut** or **Fade** (adjustable duration) in the transition bar.
- **Safe areas** overlays platform UI zones so text doesn't hide under app chrome.
- **Hotkeys:** configurable global shortcuts for transition, record, stream, mute, and scene 1–9.

---

## 12. Automation rules

The **Rules** tab: *when X happens, if Y is true, do Z*.

- **Triggers:** stream start/stop, record start/stop, scene change, every N seconds, time of day, chat keyword, output offline/recovered
- **Conditions:** scene is/isn't, streaming/recording on/off, source muted
- **Actions:** switch scene (either canvas), show/hide/toggle layer, mute/volume, start/stop recording, go live/stop, wait, notification
- Safety: per-rule cooldown (≥2 s), loop guards. Rules persist and travel in project exports.

Example: "When stream goes live → switch to Starting soon, wait 300 s, switch to Main broadcast."

---

## 13. Projects, import, and extensions

Click the **project name** in the top bar.

- **Export** saves a portable `.syrudas.json`: scenes (both tracks), rules, output presets, embedded images/media. Credentials are never exported.
- **Import** accepts:
  - Syrudas projects (full restore)
  - **OBS scene collections** (from `%APPDATA%\obs-studio\basic\scenes\*.json`) — text, images, browser sources, media, cameras, captures, and game capture convert to editable layers with transforms, crop, and visibility intact. A migration report lists anything needing manual attention (unknown plugins, devices to reconnect).
  - **Extensions**: declarative widget packs (text, shape, timer, browser widgets) — validated, sandboxed, no executable code.

---

## 14. Remote control

Production workspace → **Remote** → start. You get:
- **Web remote:** click *Open web remote* for a phone/second-screen friendly page (scene switching, go live, record, mute, stats) — no code needed.
- **REST + SSE API** on `127.0.0.1` with a per-session token for scripts and decks. `GET /api/v1` returns the self-describing endpoint list with curl examples.

The token rotates every start and is never persisted.

---

## 15. Troubleshooting

| Symptom | Fix |
|---|---|
| "No supported encoder" | Update GPU drivers; check NVIDIA/AMD/Intel GPU is enabled |
| Platform won't appear in preflight | It needs a stream key (and some need their ingest URL pasted) |
| Virtual cam black in meeting app | Make sure **Virtual cam** shows "VCam on"; reselect "Syrudas Virtual Camera" in the app |
| YouTube chat won't connect | Token expired — generate a fresh OAuth token with `youtube.readonly` |
| Follower alerts error 401/403 | Token needs `moderator:read:followers` and must belong to the broadcaster account |
| Game capture shows nothing | Start the game and wait a few seconds — the source names the window or game it is looking for. If it names the wrong one, re-pick the game from **Sources → Games** |
| **Geometry Dash** (and similar borderless/windowed games) | Start GD first and leave it on screen — then add it from **Sources → Games** while it is visible. GD only exists as a window while it runs; there is nothing to capture when it is closed. Once added, it re-attaches whenever GD is up, and holds across title/suffix changes |
| **Rocket League, Fortnite, and other anti-cheat games** | These run Easy Anti-Cheat/BattlEye, which blocks ordinary capture hooks. Since 1.15.0 Syrudas detects the block and **retries automatically in anti-cheat compatibility mode** — you'll see a brief "retrying in compatibility mode" note, no setting needed. If a game still refuses both attempts (strictest titles), use the **Windows** tab (window capture) or Displays instead |
| Game capture stops when the game switches to fullscreen or windowed | On 1.12.0 and earlier, matching used the exact window title and games rename their window per display mode — update to 1.13.0+ (matching now follows the game's program name, in both borderless and fullscreen) |
| "Any fullscreen game" doesn't attach | On 1.12.0 and earlier it only ever attached while the game itself was the front window — update to 1.13.0+. On all versions, the game must actually cover a display |
| Preview looks frozen while you Alt-Tab to Syrudas | The game stopped rendering while it is not in front (especially exclusive fullscreen). This is the game pausing, not the capture — play in the game and the frames flow. Recording/stream hold whatever the game rendered while it ran |
| Twitch Enhanced Broadcasting unavailable | Works with the bundled FFmpeg out of the box — hover the toggle for the exact blocker; if you set `SYRUDAS_FFMPEG_PATH`, make sure it points to FFmpeg 8.0+ |
| Recording corrupted after crash | Use MKV format — it survives process termination |
| Recorded or streamed audio is static/noise | Update to 1.11.1+ — a mixer bug turned audio into noise on PCs whose Windows audio device runs at 44.1/96 kHz instead of 48 kHz |
| Recorded video is choppy while gaming fullscreen | Update to 1.11.4+ — combines two fixes: the covered-window throttle (1.11.2) and a game-capture engine cap that limited gameplay to ~30 fps (1.11.4). On 1.11.1 and earlier, keep the Syrudas window visible (second monitor or beside a windowed game) while recording |
| Recorded video smears or ghosts during fast motion | Update to 1.11.3+ — recordings now use quality-based encoding instead of a fixed streaming bitrate. On 1.11.2 and earlier, raise the recording bitrate to 40–60 Mbps |
| OBS import layer in wrong place | Import assumes a 1920×1080 canvas; adjust scale after import |
| App freezes or stops responding | Attach the freeze log when reporting it: `%APPDATA%\Syrudas\diagnostics.log` (it records main-loop stalls, renderer heartbeats, encoder and game-capture flow, and display changes; one previous session is kept as `diagnostics-prev.log`) |
