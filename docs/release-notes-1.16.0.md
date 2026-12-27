# Syrudas 1.16.0 — Release Notes

**Release date:** December 26, 2026
**Type:** Feature — monitor playback goes to your output device

## Headline

**Listen to the program mix through the output device you actually want to hear it on.** Headphones, gaming headset, studio monitors, or your capture loopback — the monitor path is now selectable in the Audio mixer, **"Listen on"** dropdown, and remembered between launches.

## What's new

- **Monitor output selector** in the Audio mixer. Pick the hardware output for local listening (headset vs. speakers, HDMI loopback, etc.), or leave it at the system default.
- Per-source **Monitor** toggles (existing) route to that chosen device, right now and on future launches — saved on this machine.
- **Recording and streaming buses don't change**: only local playback is routed. What viewers and the recording get is untouched.
- Clean fallbacks: environments that don't support device selection report it instead of silently doing nothing.

## Useful for exactly what you're doing

| Scenario | Setting |
|---|---|
| You're playing fullscreen, want to hear the game's mix on your headset while recording | Audio mixer → **Listen on** → your headset |
| Elsewhere on stream, want speakers or a loopback on a second monitor | Change the same dropdown; the monitor switches keep working, files keep their independent mix |
| You don't want monitoring at all | Disable **Monitor** per source; the device choice stays for next time |

## Verification

New unit tests cover device routing and the unsupported-environment fallback (`tests/audioMonitorSink.test.mjs`), including restoring the OS default output. Full battery **111/111 unit tests**, type checks and lint clean.

## Upgrading

1. Download from this release's assets:
   - `Syrudas-1.16.0-Setup.exe` (installer), or
   - `Syrudas-1.16.0-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.16.0-Setup.exe    e4aff2b74aa79b6ef24016ef90443e47a80155bb1c24ddb415c4cb29985130d2
Syrudas-1.16.0-Windows.exe  c9a410ffce3ac3a23dbf7d48d20bf337db8cf5a31c2a84356f60e28b969795c0
```