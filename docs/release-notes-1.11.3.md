# Syrudas 1.11.3 — Release Notes

**Release date:** December 2, 2026
**Type:** Hotfix

## What's fixed

**Recorded video could smear or "ghost" during fast motion.**

Local recordings were encoded at a fixed streaming-style bitrate (the same kind of tight bitrate a live stream uses). On games with fast full-screen motion, that budget ran out and the picture smeared into trails and blur, especially at 1080p60. The problem became obvious after 1.11.2 made recordings run at true full frame rate — before that, the throttled mostly-static picture hid it.

Recordings now use quality-based encoding (VBR with a constant quality target, the same approach OBS uses for recordings): the encoder spends as many bits as the motion needs instead of being capped, so fast gameplay stays sharp. This works on NVIDIA NVENC, AMD AMF, and Intel Quick Sync.

Notes:

- **Recording files will be larger** — the bitrate now follows the content (typically 20–50 Mbps for fast 1080p60 gameplay) instead of staying pinned to the recording bitrate setting.
- The recording **bitrate setting no longer affects local recordings**; it still applies to live streams, which keep fixed-bitrate encoding as streaming platforms require.

## Do I need this update?

Update if either of these is true:

- Your recordings look smeared, blurry, or "ghosty" when the game moves fast.
- You record at 1080p60, where the old fixed-bitrate recording was most starved.

If you only livestream and never record locally, this update changes nothing for you.

## Upgrading

1. Download from the **Syrudas Studio** Google Drive folder:
   - `Syrudas-1.11.3-Setup.exe` (installer, 168.3 MB), or
   - `Syrudas-1.11.3-Windows.exe` (portable, 150.9 MB)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.11.3-Setup.exe    ef4253203ec2b96889f658f973137a4911754ca677de3fc518e0a367e6f2151c
Syrudas-1.11.3-Windows.exe  62746e22d3c60788295a0dedf0a6efff8faf494df3839fd9c731e1a0e8a7b32c
```
