# Syrudas 1.13.0 — Release Notes

**Release date:** December 18, 2026
**Type:** Game capture fix

## Headline

**Game capture now works for borderless and fullscreen games.**

If game capture has ever sat there showing nothing while your game ran fine — in **borderless** *or* **exclusive fullscreen** — this update is for you. Two separate bugs were found, reproduced with real capture runs, and fixed.

**1. The capture remembered your game's exact window title — and games rename their window all the time.**

When you pick a game, Syrudas stored its window title as the target. But games change that title when switching between windowed, borderless, and fullscreen ("… - 1920x1080", "… DX12" suffixes appear and disappear), so after a display-mode switch the saved name stopped matching and the capture silently looked for a window that no longer existed. It reported nothing useful and delivered zero frames in either mode.

Syrudas now tolerates title changes in both directions — the saved name may be longer *or* shorter than the current one — and falls back to the game's **program name** (`game.exe`), which is recorded automatically whenever you pick a game from **Sources → Games**. Capture keeps working through mode switches, resolution changes, and even untitled game windows.

**2. "Any fullscreen game" silently required the game to hold focus.**

The capture engine only ever inspected the front window, so it never attached while you were typing in chat, checking a browser, or looking at Syrudas itself — which is exactly when you'd check whether capture worked. It now finds fullscreen games by geometry no matter what is in front (preferring the game you're actually playing), attaches to it, and follows the next game when the current one closes.

## Everything else in this release

- **The capture says what it is doing.** While it searches, instead of a bare "waiting" you now see exactly what it is looking for — for example *"Looking for "My Game" — open the game and it attaches itself"* or *"Looking for a game covering a display"*. When a game closes it says it is looking for the next one.
- **Stopping is instant.** A capture that is still searching for its game now stops the moment you ask it to.
- The game-capture test harness gained an executable-targeting mode and window focusing, so this matrix is regression-tested going forward.

## Do I need this update?

Update if you use the **Game capture** source (Sources → Games) — which is the recommended way to capture games, or if "Any fullscreen game" never seemed to attach.

If you are unsure which version you are on: older versions go quiet after a game switches display mode and never explain what they are looking for.

## Upgrading

1. Download from the **Syrudas Studio** Google Drive folder:
   - `Syrudas-1.13.0-Setup.exe` (installer, 168.4 MB), or
   - `Syrudas-1.13.0-Windows.exe` (portable, 150.9 MB)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

Tip: re-add your game once from **Sources → Games** after upgrading — that records the game's program name alongside its title, giving the capture the strongest possible target.

## Checksums (SHA-256)

```
Syrudas-1.13.0-Setup.exe    8d511cbb0c7106a68b3f817e5ffcdfc2c88f57f0b5f3db2a49648fb70fa6435f
Syrudas-1.13.0-Windows.exe  9d3d34834465c65831a8801845f58c859c1b9d54e7d0a6f31d23366841a292f8
```

## Verification

Reproduced both failure modes on real capture runs before fixing them (0 frames in the failing scenarios), then verified the complete matrix afterwards: windowed, borderless, and exclusive-fullscreen targets captured in **both** targeted and any-fullscreen modes — with the game in front *and* in the background — plus window-title drift in both directions and program-name fallback cases, all with strict frame counts and content checks. The static checks (type checks, lint, 101 unit tests) and the game-capture end-to-end suite (including hook-failure classifications) pass.

## Note for 1.12.0 testers

If you received files named `Syrudas-1.12.0-*` a few hours after the original 1.12.0 note went out, those files already contained these game-capture fixes; their contents correspond to 1.13.0. The file names and checksums in the 1.12.0 note describe that release's original build. Always prefer the files listed above.