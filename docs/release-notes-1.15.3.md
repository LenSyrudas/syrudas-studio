# Syrudas 1.15.3 — Release Notes

**Release date:** December 26, 2026
**Type:** Fix — stop finalizes in seconds, not tens of seconds

## Headline

**Pressing Stop no longer seconds-spins while a multi-gigabyte recording gets re-written on disk.** MP4 recordings now finalize the way MKV does—immediately—by writing a **fragmented MP4** container with no whole-file second pass.

## What was actually slow

Your MP4 settings made FFmpeg do a `+faststart` rewrite: on close, it moves all the little housekeeping atoms to the front of the file by literally **copying the entire recording a second time.** That is tens of seconds of disk work on any substantial recording, and it's why stop felt bad while it happily finalized in a few hundred milliseconds in short tests.

**Now:** `-movflags +frag_keyframe` streams the container progressively with no rewrite. Finalization is file-size-independent. All MKV/FLV/MP4 paths still strictly decode cleanly.

If a particular media player won't open the fragmented file (older ones or certain online video hosts), that's still valid MP4 — it's the layout today, widely supported; if you specifically need classic flat MP4 for a picky destination, switch to MKV in the Record tab instead.

## Also added

**Explicit stop-stage timings in the diagnostics log.** After each recording stop you'd see e.g. `stop timings (ms): { stopMs: 80, exitMs: 79, finalizeMs: 1 }` — so if stopping ever feels slow again, you'll have exact, named seconds (encoder-exit vs. finalization) instead of speculation.

## Verification

- The full recording suite passes for **all three formats** (strict decode, simultaneous record+stream, correct failure rejection).
- The flag was isolated on this exact FFmpeg build: `+frag_keyframe+empty_moov` **fails** in this build, `+frag_keyframe` works — this is why the right one was picked rather than a guess.
- New stop-stage timings proven to be returned from native encoder stop paths and logged on stop.
- Type checks and lint clean.

## Do I need this update?

Yes — if recordings took their time closing on 1.15.2.

## Upgrading

1. Download from this release's assets:
   - `Syrudas-1.15.3-Setup.exe` (installer), or
   - `Syrudas-1.15.3-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.15.3-Setup.exe    bf27a976312c8ffe8d9e57be419863ad1516fce4f7da876992942e7c4c4070c9
Syrudas-1.15.3-Windows.exe  f0170eb155ff9d3c76a9c9082caac9b3096d32f8204edd3398d40e5aa4f4f50b
```