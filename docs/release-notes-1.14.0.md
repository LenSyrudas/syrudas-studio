# Syrudas 1.14.0 — Release Notes

**Release date:** December 19, 2026
**Type:** Simplicity rebuild — an interface that reads like a streamer tool

## Headline

**The app now speaks streamer, not engineer — and every button you need is actually visible.**

This is the "easier than OBS / simpler than Streamlabs" pass. Two things were making Syrudas harder to use than it needed to be, and both are gone.

### 1. Primary buttons in dialogs were invisible (this affected almost every decision point)

An inherited-style bug left the app's main action buttons — **Start setup**, **Go live**, **Record**, **Record program locally** — drawing as *transparent backgrounds with dark text* inside dialogs. On the dark interface, the single most important buttons in the app were effectively **invisible**: the first-run screen looked like it had no way to continue, and the go-live checklist looked like it had no way to go live.

Root cause: the colour palette was scoped to the app window, but dialogs render *outside* that scope. The palette now applies everywhere dialogs and menus appear. Verified visually across the wizard and the go-live checklist.

### 2. The interface now uses the words you already know

| Before | Now |
|---|---|
| Multistream | **Go Live** |
| Multistream preflight | **Go live checklist** ("nothing goes out until you press Go live") |
| Scene collection | **Scenes** |
| Layers | **In this scene** |
| Audio mixer · "48 kHz · processed · per-source bus split" | **Audio · N inputs** — "Control what each destination hears" |
| Transform | **Position & size** |
| Add widget | **Add to scene** |
| Encoder / Platform / Outputs / Rules tabs | **Video / Chat / Destinations / Automation** |
| FFMPEG BUNDLED / MEDIA ENCODER AVAILABLE | **Hardware encoding / Software encoding** (details on hover) |

Also: the first-run wizard's real action ("Start setup") is now the visually dominant button, with the tour demoted to a quiet link — before, the tour link was the loudest thing on a screen whose continue button was invisible. The utility tab row (which had always overflowed its grid with the sixth tab hanging onto a second row) now fits on one line.

## Do I need this update?

Yes — for everyone. Even if you knew where everything was, the invisible dialog buttons wasted your time on first run and at every go-live.

## Upgrading

1. Download from the **Syrudas Studio** Google Drive folder:
   - `Syrudas-1.14.0-Setup.exe` (installer), or
   - `Syrudas-1.14.0-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.14.0-Setup.exe    c69987fa1d7fc614d4c71bdad9aac60881b3c50e54756d76401a398c26516caf
Syrudas-1.14.0-Windows.exe  962ece2d058324c9782f4c88f142e5268372a09e0a7b646599e385d0190fcce1
```

## Verification

The rebuilt surface was driven in a real browser: wizard and checklist screens screenshotted before/after, computed styles checked to confirm the palette resolves inside portaled dialogs, tab row verified on one line. Type checks, lint, and the unit suites (36 tests focused on this surface, full 101 battery) pass.