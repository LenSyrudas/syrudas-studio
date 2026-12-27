# Syrudas 1.16.3 — Release Notes

**Release date:** December 27, 2026
**Type:** Polish — compact styling for the mixer's "Listen on" picker

## Headline

**The "Listen on" hardware output picker now matches the mixer's caption style.** The monitoring device selector added in 1.16.0 rendered at default form size, noticeably larger than the tiny HUD typography around it. It is now a compact 26px dropdown at the mixer's 9px caption scale with tightened spacing, sitting cleanly beside the MIXES legend at the foot of the mixer.

No behavior changes: device choice, monitoring, and stream/recording mixes work exactly as in 1.16.0–1.16.2.

## Verification

- Full unit battery green (95 node subtests + native project/remote/browser-source/replay suites)
- Lint and types clean on the rebuilt package

## Do you need this update?

Only cosmetic — take it if the oversized selector at the bottom of the mixer bothered you; otherwise 1.16.2 remains fully functional.

## Upgrading

1. Download from this release's assets:
   - `Syrudas-1.16.3-Setup.exe` (installer), or
   - `Syrudas-1.16.3-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.16.3-Setup.exe    8557e3e14ec39a8970472e7963e301f78b962bc9053e819377505b857ff53f6c
Syrudas-1.16.3-Windows.exe  45178c32a8dcf552b4334665a5ba0c62ffd243f33eb13f4b04e2fdb94cbababe
```
