# Syrudas 1.13.1 — Release Notes

**Release date:** December 19, 2026
**Type:** Game capture refinements and diagnostics

## What's changed

Follow-up to the 1.13.0 game-capture fixes, focused on the cases where a capture still can't find its game — and on making those cases diagnosable instead of mysterious.

**Better at finding fullscreen games.**

- The fullscreen probe now accepts games that cover a display *nearly* exactly (96% or more) instead of an exact 2-pixel match. Real games — especially exclusive modes and some engines — leave small edge gaps that previously made them invisible to "Any fullscreen game".
- Windows shell and hosted-app windows (Settings, UWP apps, the taskbar, desktop) can no longer be mistaken for a game.

**It explains itself while it searches.**

- While waiting, the capture now says what it is looking for and what to do — and if the source was created before 1.13.0 (it only remembers a window *title*), it tells you to re-add the game from **Sources → Games**, which binds the capture to the game's program name and survives title changes.
- New: while a search is stuck, Syrudas periodically logs a snapshot of the windows it can actually see (`title | program | class | geometry`) into `%APPDATA%\Syrudas\diagnostics.log`. If capture ever fails to attach again, that log now contains the answer — send it in and there is no guessing.

## Do I need this update?

If 1.13.0 still didn't capture your game: yes — install this, **re-add the game once from Sources → Games** (the picker lists the running game's current window), and if it still doesn't attach, keep Syrudas open for about 30 seconds with the game running and send `%APPDATA%\Syrudas\diagnostics.log`. The window snapshots will show exactly why.

## Upgrading

1. Download from the **Syrudas Studio** Google Drive folder:
   - `Syrudas-1.13.1-Setup.exe` (installer), or
   - `Syrudas-1.13.1-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.13.1-Setup.exe    112a381b2b57b45f9f6229b1913fb48628bbf8c73e9049b6db516007ec5a8ac8
Syrudas-1.13.1-Windows.exe  4250135b043cee4cb0b4a45a0e2757380554a4f4a408f09abb936132f2ed0c4b
```

## Verification

Headless capture matrix (windowed / borderless / exclusive × targeted / any-fullscreen) re-verified end to end with strict frame counts, and a deliberately failing search was used to confirm the new window-snapshot diagnostics appear in the log with correct titles, programs, classes, and geometry. Type checks, lint, and the unit suites pass.