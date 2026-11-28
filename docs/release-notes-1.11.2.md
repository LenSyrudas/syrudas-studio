# Syrudas 1.11.2 — Release Notes

**Release date:** November 27, 2026
**Type:** Hotfix

## What's fixed

**Recorded video could come out choppy while you played a game fullscreen.**

When a fullscreen game covers the Syrudas window, Windows and Chromium treat Syrudas as a hidden background app and slow its rendering down to save resources. The preview canvas then only redrew a few times per second, and the recorder kept capturing the same stale frame — the finished video played at an effective 20–30 fps with visible stutter, even though the file claimed 60 fps. Audio was never affected.

Syrudas now tells Chromium to keep rendering at full speed even when its window is covered or occluded, so recordings stay smooth while you play fullscreen.

## Do I need this update?

Update if either of these is true:

- Your recordings look choppy or stuttery when you record gameplay with the game in fullscreen.
- You play fullscreen on the same monitor as Syrudas (single-monitor setups are the most affected).

If you keep Syrudas visible on a second monitor while you record, you were never affected — but we still recommend updating.

## Upgrading

1. Download from the **Syrudas Studio** Google Drive folder:
   - `Syrudas-1.11.2-Setup.exe` (installer, 168.3 MB), or
   - `Syrudas-1.11.2-Windows.exe` (portable, 150.9 MB)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.11.2-Setup.exe    03693a6e783124b0bdbcae5c983338766ef12b099b013a2368d173051ba3d294
Syrudas-1.11.2-Windows.exe  9398423229544ec3a8fe87bb802c892e8dedbd81cd1e788f003cb9edee20822e
```
