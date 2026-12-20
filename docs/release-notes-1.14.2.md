# Syrudas 1.14.2 — Release Notes

**Release date:** December 20, 2026
**Type:** Fix — Game Pass / Epic-style games capture again; diagnostics show everything

## Headline

**A guard added in 1.13.1 was secretly excluding an entire class of games. That's fixed — and the capture's self-diagnostics can no longer hide a window from you (or from a bug report).**

### What regressed

In 1.13.1, "Any fullscreen game" discovery learned to ignore Windows shell and hosted-app chrome — so a maximized Settings window would never be mistaken for a game. The list of excluded windows also included `ApplicationFrameWindow` / `ApplicationFrameHost`… which is exactly where **Microsoft Store / Game Pass (UWP) games** live. Those games became invisible to capture overnight.

If your game comes from the Xbox app, Game Pass, or is a Store title — this is why 1.14.x "didn't capture again" even though 1.13.x-era builds were improving.

**Fixed:** the exclusion list now covers only genuine shell/desktop chrome (plus Syrudas itself and Windows Settings, which can genuinely cover a display). A hosted game window covering a display is a legitimate target again.

### The diagnostics now show every window, unfiltered

Your log previously said `windows(14)` but the message budget cut it off after ~6 entries — so a game could be invisible *in the very log meant to explain why it wasn't found*. The scanner now:

- lists **all** visible windows in the snapshot (verified: 16 entries in a single line)
- orders them **minimized first, then largest first** — a game outranks tooling when space is scarce
- keeps marking `MINIMIZED` windows (where exclusive games hide when you Alt-Tab)

So any future capture problem is diagnosable from one glance at `%APPDATA%\Syrudas\diagnostics.log`.

## Verification

Full capture matrix re-run end to end with strict frame counts after the fix — windowed, borderless, and exclusive-fullscreen targets captured in both targeted and any-fullscreen modes: **5/5 green (529–552 frames each)**. The window scan was exercised against a deliberately wrong target and confirmed to enumerate every window (16/16), correctly ranked.

## Do I need this update?

Yes, if your game comes from Game Pass / the Xbox app / Epic / the Microsoft Store — or if 1.14.x stopped capturing games that earlier builds handled.

## Upgrading

1. Download from this release's assets or the Drive folder:
   - `Syrudas-1.14.2-Setup.exe` (installer), or
   - `Syrudas-1.14.2-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

Tip: with the game open, add it fresh from **Sources → Games** — that stores both its window title and its program name, which is the most robust target we know how to build.

## Checksums (SHA-256)

```
Syrudas-1.14.2-Setup.exe    e7b2e2041564e6d5ba0b8d60af438998e89173c9bf720312a0430488175859c0
Syrudas-1.14.2-Windows.exe  16c759c4dd2afe36e923002bf038dbc962c62b3d77e731e9108cc4eadc206357
```