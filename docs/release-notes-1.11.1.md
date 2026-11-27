# Syrudas 1.11.1 — Release Notes

**Release date:** November 27, 2026
**Type:** Hotfix

## What's fixed

**Recorded or streamed audio could turn into pure static on some PCs.**

On computers whose Windows audio device runs at 44.1 kHz or 96 kHz — common with gaming headsets, USB DACs, and some motherboards' audio — any captured app audio (game sound, browser, music player) was replaced by noise in recordings and live streams. The audio sounded fine through your speakers; only the recording/stream was affected. Video was never affected.

The cause was internal: Syrudas captures app audio at a fixed 48 kHz, but the mixing engine ran at whatever rate the Windows sound device was set to. On PCs where those two rates didn't match, the audio queue between them overflowed and scrambled the sound. The mixing engine now always runs at 48 kHz internally, so recordings and streams stay clean no matter what format your audio device uses.

## Do I need this update?

Update if either of these is true:

- Your recordings or streams have static/noise instead of game or app audio.
- Your Windows audio device is set to anything other than 48 kHz (check: **Settings → System → Sound → your output device → Format**).

If your audio has been fine, this update changes nothing for you — but we still recommend it, since the fix removes a whole class of device-dependent audio problems.

## Upgrading

1. Download from the **Syrudas Studio** Google Drive folder:
   - `Syrudas-1.11.1-Setup.exe` (installer, 168.3 MB), or
   - `Syrudas-1.11.1-Windows.exe` (portable, 150.9 MB)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, and settings are all preserved.

No changes to your audio device settings are needed before or after updating.

## Checksums (SHA-256)

```
Syrudas-1.11.1-Setup.exe    4d450d365ba268501c3718a9431f950b2ac1b135eba7d303ebdfccb45bcc3411
Syrudas-1.11.1-Windows.exe  a6d13a6be5dc7d56473c1c8328693ae169fa82b4311169b0feb7b612ac2b19dd
```
