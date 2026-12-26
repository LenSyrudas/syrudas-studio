# Syrudas 1.15.1 — Release Notes

**Release date:** December 26, 2026
**Type:** Fix — recording starts in one click, never blocked by a hidden dialog

## Headline

**Click Record and recording simply starts.** No save dialog standing between you and the file — just a recording in your videos folder with a timestamped name, like OBS.

## What was going wrong

Every Record click used to open a **native "choose where to save" dialog** before anything could be recorded. On Windows — especially with more than one monitor or with other apps in front — that dialog can open *behind the studio or on the other screen*. If you never saw it, the app just sat there: no recording, no error, and every further click said "already starting". To a normal user the app looked completely hung.

The diagnostics trail made it plain: no `recording start`, no chunks ever arrived — the encoder never even got a chance.

**Now:** recordings default to `Videos\Syrudas Recordings\` with a timestamped filename. The picker still exists, but it's your choice, not a gate.

## What's new

- **One-click Record** — no modal dialog at all by default. Native MKV/FLV/MP4 recording starts immediately.
- **A recordings-folder preference** in the **Record** tab shows exactly where files land ("Folder: … (change)"). Clicking it opens a folder picker *only when you ask for it* — and it's remembered between launches.
- **Manual destination picker stays available** (`chooseRecordingFile({ manual: true })`) for anyone who wants to name each file individually.
- **Empty/early stops are honest**: stop right after starting and you get *"The recording stopped before any frames were captured"* instead of a failure looking like a crash.

## Verification

New `tests/recordingPath.test.mjs` covers the destination logic end to end — timestamped unique filenames, Windows-illegal-character scrubbing, format fallbacks (unknown → MKV), nested-folder creation, and preference round-trips incl. corrupt-file and relative-path fallbacks. Full battery: **108/108 unit tests**, type checks, lint clean.

## Do I need this update?

Yes — if Record ever just sat there doing nothing, or said "already starting" forever.

## Upgrading

1. Download from this release's assets:
   - `Syrudas-1.15.1-Setup.exe` (installer), or
   - `Syrudas-1.15.1-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.15.1-Setup.exe    115e8de2127fcf8abe43d74d9e1344d0524446123c7e88a0404857bc7604ba14
Syrudas-1.15.1-Windows.exe  ea8af9ead0eda92b13ca8d5e4645fdfbf32be9e5c65a4c32ad236397cf0fde8a
```