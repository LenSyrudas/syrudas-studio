# Syrudas 1.15.2 — Release Notes

**Release date:** December 26, 2026
**Type:** Performance — smoother games while recording, faster stop

## Headline

**Recording no longer steals the game's CPU cycles, and Stop finishes noticeably sooner.**

If Geometry Dash or Rocket League felt slightly frame-jumpy while recording, this is the release for that.

## What changed

**Cheaper intermediary encoding (biggest in-game fps win).**
Local recording used to first encode the program canvas to **VP9 in software** via the browser's MediaRecorder *and* re-encode it on the GPU — two expensive encodes competing with the game. VP9 at 1080p60 eats a large chunk of CPU. The intermediate codec is now **VP8**, which costs dramatically less CPU for a visually equivalent intermediary — the **final output still goes through your GPU's hardware encoder**, so recording quality is unaffected. Streaming (RTMP) keeps its own path, unchanged.

**Intermediate bitrate follows your recording settings.**
There's no longer an arbitrary 24 Mbps VP9 floor. Recordings now feed the GPU at your chosen bitrate (capped sensibly), so you're not burning extra cycles for an unnecessarily resampled intermediary.

**Stop resolves faster.**
The main video recorder and the clean-feed (VOD) audio recorder used to stop **one after the other**, stacking their flush latencies on top of native finalization. They now stop **in parallel**, so stopping the app noticeably quicker feels snappier — and the stop-time ceiling guarantees it can never hang.

## Do I need this update?

Yes — if recording made gameplay feel jumpy, or Stop felt slow on 1.15.1.

## Upgrading

1. Download from this release's assets:
   - `Syrudas-1.15.2-Setup.exe` (installer), or
   - `Syrudas-1.15.2-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Verification

New regression test asserts the intermediate codec preference (VP8) and settings-derived bitrate floor. Full battery **109/109 unit tests** (including the recording-path suite and stop-stress scenarios), type checks and lint clean; stop path remains bounded by the 25 s/30 s/35 s ceilings from 1.14.1.

## Checksums (SHA-256)

```
Syrudas-1.15.2-Setup.exe    1197751bda03c140c34443a07330761958884376dc50d8b9e179dfba0e00545f
Syrudas-1.15.2-Windows.exe  7422b0c59dd1b97129e3ae2848c0d654fab0971e2a33788436bd6b0b8b45dd8b
```