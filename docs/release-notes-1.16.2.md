# Syrudas 1.16.2 — Release Notes

**Release date:** December 27, 2026
**Type:** Fix — duplicated output args were corrupting recordings and machines-fps hits

## Headline

**A duplicated output-argument line in the native recorder made every recording also spawn a default‑codec re‑encode into the same file.** That’s what gave you corrupted/dt/SAR errors, slow closes, and stuttery gameplay back-to-back. It is removed, and the video/audio codecs you choose are now the only ones used.

## The root cause (verified, not guessed)

Local recordings used to assemble two `-y -f <format> <file>` argument pairs by accident, so the file worker did a *copy* of the HW encode **and also a default `libx264` + `libvorbis` software re-encode** into the same destination. That produced:

- audio/video metadata taken over by default codecs (`libx264`, `libvorbis`) rather than NVENC/AAC
- `non monotonically increasing dts` / `File extends beyond end of segment` container errors during strict decode
- extra CPU work re-encoding the same frames while a game is running (frame hitching)
- longer stop as the duplicate encoder shut down

**Now exactly one output stream is muxed, with your selected hardware video codec and AAC audio.**

## Also reverted (performance churn not helping)

- **VP8 intermediate → VP9**, since the field reported the VP8 experiment made gameplay stutter — not an improvement on this Chromium/Windows path.
- **Fragmented MP4 experiment reverted to `+faststart.** The one valid fast-start-layout reason for the earlier experiment — no container rewrite on every close — is matched by this fix’s own stop timings, and the recording suite is green on this known-compatible layout.

## Verification

Hard proof from live DevTools inspection of the packaged build: the offending worker emitted **two** `-y -f <format> <file>` pairs before the fix, then exactly one after. After the change:

- Recording suite **all three formats strict-decodes clean** (MKV / FLV / MP4)
- Simultaneous record + stream passes, expected failures still rejected correctly
- Stop-stress suite passes; measured stop timings are back in the milliseconds range instead of seconds
- Full unit battery **111/111** plus native stop-stress suite

## Do you need this update?

**Yes**, if stopping a recording hung or took many seconds on 1.15.x / 1.16.x, or if recordings were jumpy / audio mismatched.

## Upgrading

1. Download from this release’s assets:
   - `Syrudas-1.16.2-Setup.exe` (installer), or
   - `Syrudas-1.16.2-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.16.2-Setup.exe    9b8477639e0a18b8aa4b2268e9500c85193ae3e609702494fa8fc66b8a7c3d91
Syrudas-1.16.2-Windows.exe  a8fbeed0c339cc5c979aa7f43a26c3088a93710bead35fb9f73c2a32d3c3d848
```