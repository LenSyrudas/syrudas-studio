# Syrudas 1.11.4 — Release Notes

**Release date:** December 2, 2026
**Type:** Hotfix

## What's fixed

**Game capture ran at half frame rate — recordings and streams showed ~30 fps of game motion.**

The game-capture engine deliberately sampled only every second frame to save bandwidth. That capped captured gameplay at 30 unique frames per second, so fast games looked slightly stuttery in recordings and streams even on PCs that could easily run 60. This was the remaining choppiness after 1.11.2 fixed window throttling.

Game capture now delivers every frame the engine produces (measured 56–60 fps on real hardware, up from ~29). A PC that can't keep up degrades gracefully — it drops to the newest frame instead of stalling — so this change is safe on weaker machines too.

## Do I need this update?

Update if either of these is true:

- You capture games with the **Game capture** source (not display capture) and your recordings or streams look slightly less fluid than the game feels.
- Your game and monitor run at 60 fps or higher — the cap was most visible there.

Display-capture and camera sources were never capped; this only affects the dedicated game-capture layer.

## Upgrading

1. Download from the **Syrudas Studio** Google Drive folder:
   - `Syrudas-1.11.4-Setup.exe` (installer, 168.3 MB), or
   - `Syrudas-1.11.4-Windows.exe` (portable, 150.9 MB)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.11.4-Setup.exe    dca212b0f9e43ba05d6d445e9b702c29f3b6cd1536db8c5d899fe8ed91c820ea
Syrudas-1.11.4-Windows.exe  c1e2e45e141dedbc8b36959006f9fb5957022ca38b5d99db2fdb8f85651c825d
```
