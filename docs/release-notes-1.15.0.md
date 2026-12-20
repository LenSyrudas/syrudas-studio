# Syrudas 1.15.0 — Release Notes

**Release date:** December 20, 2026
**Type:** Feature — anti-cheat games (Rocket League, Fortnite…) capture automatically

## Headline

**Rocket League and other anti-cheat games now capture — with zero setup.**

Games protected by Easy Anti-Cheat or BattlEye — **Rocket League**, Fortnite, Apex, and similar — reject the ordinary capture-hook injection that game capture depends on. OBS's answer is a manual *"anti-cheat hook compatibility"* checkbox; Syrudas now handles it for you:

- When a hook is refused, the capture **detects the block and retries automatically in compatibility mode** — you'll see a brief *"retrying in compatibility mode (Rocket League, Fortnite…)"* status and nothing else to do
- If a title refuses both attempts (the strictest protections), it says so plainly and points to the reliable fallback: **Windows** tab (window capture) or display capture
- No setting, no rebuilding sources, no guessing

This rides on all prior capture hardening: title-drift-proof matching, program-name anchoring, Game Pass / Microsoft Store (UWP) discovery, focus-independent "Any fullscreen game", and the diagnostics that list **every** window when something won't attach.

## Your two games, specifically

| Game | What to do |
|---|---|
| **Geometry Dash** | Start GD first (its window only exists while it runs) → **Sources → Games → Geometry Dash**. It re-attaches every launch and survives title changes |
| **Rocket League** | Add it the same way. RL runs Easy Anti-Cheat — Syrudas now retries in compatibility mode automatically. The Alt-Tab caveat applies: RL pauses rendering while it isn't in front, so check the preview with RL playing |

## Verification

The game-capture end-to-end suite was extended to drive the new path and passed clean: a blocklisted target produces **one automatic compatibility-mode retry** (visible in the status stream: teardown → new source → attempt) before settling on the honest classified error when truly unhookable. Existing strict pipelines — title matching, hook + frame flow, matrix (windowed/borderless/both/fullscreen × targeted/any-fullscreen) — all pass. Type checks and lint are clean.

## Do I need this update?

Yes, if you stream Rocket League, Fortnite, or anything with Easy Anti-Cheat — or if you want automatic recovery instead of a checkbox.

## Upgrading

1. Download from this release's assets:
   - `Syrudas-1.15.0-Setup.exe` (installer), or
   - `Syrudas-1.15.0-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

Tip: with each game open, add it once from **Sources → Games** — that stores its window title *and* program name, the most robust target we know how to build.

## Checksums (SHA-256)

```
Syrudas-1.15.0-Setup.exe    ed964cef2d856d983b67ffc6fc2591d519946a62b6af886bac950dbe21db5e3d
Syrudas-1.15.0-Windows.exe  84a7f8fb3a077abde453f6b6b5326244d1fbe9d397a92653a0c18f7797f93b92
```