# Syrudas 1.12.0 — Release Notes

**Release date:** December 18, 2026
**Type:** Reliability and clarity update

## What's new

**A full reliability and usability pass over the whole app.** Every part of Syrudas — the encoder engine, streaming, recording, game capture, chat, the remote API, and the interface — went through a systematic audit. This release fixes what the audit found and makes the app say what it means, in plain words, everywhere.

Nothing about your workflow changes: scenes, sources, destinations, rules, and settings are all preserved.

## What's fixed

**Streams and recordings can no longer get stuck or leave you without a Stop button.**

- Clicking **Go live** twice while the first stream was still starting used to tear down the stream that had just come up successfully. Extra clicks are now simply ignored.
- Clicking **Record** twice while the save dialog was open could leave a recording running with no way to stop it from the app. Same protection now applies here and to the vertical stream.
- The interface no longer wedges in "Stopping…" forever (or hides the Stop stream button) after a multi-encode session or a partial frame-delivery failure. A stopped browser capture now also stops its encoder instead of streaming in silence.

**Crash and hang fixes.**

- Stopping a stream or recording at the same moment the encoder shut down on its own could crash the whole app (a raw pipe error). Now harmless.
- A stream or recording that failed to start could hang the Stop button forever. Stopping is now guaranteed to finish.
- Dropping a web-remote connection mid-event could crash the app. Now harmless.
- Quitting the app while recording now finalizes the file first — MP4 recordings in particular stay playable instead of losing their index.

**Capture and media fixes.**

- **Game capture now works for borderless and fullscreen games.** Matching used the exact window title saved when the source was created — but games rename their window when switching between windowed, borderless, and fullscreen ("… - 1920x1080", "… DX12" suffixes come and go), so capture went completely silent after a display-mode switch, in either mode. Syrudas now tolerates title changes in both directions, falls back to the game's program name (recorded automatically when you pick the game), and only needs the game window to exist — it does not have to be the front window.
- **"Any fullscreen game" no longer requires the game to have focus.** The underlying engine only ever looked at the front window, so it silently never attached while you were in chat, a browser, or Syrudas itself — and re-checking the preview cured nothing. It now finds fullscreen games regardless of what is in front (preferring the front one), and follows the next game when the current one closes.
- While it searches, the capture says exactly what it is looking for ("Looking for "My Game" — open the game and it attaches itself") instead of a bare "waiting".
- Camera and microphone reconnects leaked a running capture each time (extra CPU, and devices stayed busy). Reconnecting now replaces the old capture in place.
- Starting a recording or the virtual camera while live no longer resizes the program canvas under the running encode — that could flash black frames or corrupt the stream. The virtual camera also no longer leaves the whole program downscaled at 720p after it stops.
- Deleted browser sources used to keep running off-screen (CPU, network, and a cap of 8 that broke new adds). They are closed properly now.
- The Twitch chat connection dropped into a 2-second reconnect loop when Twitch accepted a connection and closed it again; reconnect backoff now works as intended.

**Projects, replay, and automation.**

- Projects containing a **game capture** layer could not be exported at all ("unsupported layer type"), and OBS game-capture imports lost their target game. Fixed and covered by tests.
- A source marked "keep off the VOD track" came back included after export → import, so muted music could reappear on Twitch VODs and recordings. The setting survives a round trip now.
- **Instant Replay** could stop working for the rest of the session after one encoder error, with no way to turn it back on.
- Automation rules could silently stop firing: the loop guard counted queued rules instead of rule chains, so ordinary busy periods blocked unrelated rules. It now only stops genuine rule loops, and says so when it does.
- Chat keyword rules with a cooldown fired once per message during chat bursts; cooldowns are enforced reliably now.
- Double-clicking edits in a row needed two "Undo" presses to revert one change (development builds especially).

**Performance.**

- The replay-buffer bookkeeping was rebuilding up to 48 MB of video data on every captured chunk, which could stall the app on high-bitrate sessions — especially the freeze reports from game-capture recording. It is now assembled on demand, and the game-capture frame path drops stale preview frames instead of queuing them.

## What's clearer

- **Quick setup** now honors its promise that every step is skippable — the platform step used to trap you until you pasted a stream key. Camera and microphone steps let you switch devices instead of locking in the first pick.
- Status text speaks English: **Ready / Recording / Finalizing… / On air** instead of raw engine states like "idle" and "stopping". Recording failures explain themselves right in the Record tab instead of only in a brief notification.
- Game-capture errors are no longer drawn onto the program itself (they ended up in your recordings and on stream). Failures now arrive as notifications.
- A dead "Recording codec" control is gone — it looked like it changed the output codec but changed nothing. The Record tab holds the real, independent recording settings.
- Bitrates are shown consistently in Mbps everywhere (they used to appear as raw engine numbers like "6281.4kbits/s"), and output counts include your vertical destinations.
- Dozens of smaller wording fixes: honest preflight checks, Kick now asks for the server URL from your Kick dashboard instead of shipping one account's address, consistent names for buttons and panels, grammar, and unit consistency.

## Diagnostics

The app now keeps a plain-text freeze log at `%APPDATA%\Syrudas\diagnostics.log` (one previous session kept as `diagnostics-prev.log`). If the app ever freezes or becomes unresponsive, attach that file to a report — it records main-loop stalls, renderer heartbeats, encoder and game-capture frame flow, and display changes with timestamps.

## Do I need this update?

Recommended for everyone. Update especially if:

- You have ever seen the app crash when stopping a stream or recording, or freeze during high-bitrate game recording.
- You use game capture, Instant Replay, browser sources, or automation rules.
- You export projects (especially ones with game capture) or use the VOD clean-feed feature.

## Upgrading

1. Download from the **Syrudas Studio** Google Drive folder:
   - `Syrudas-1.12.0-Setup.exe` (installer, 168.4 MB), or
   - `Syrudas-1.12.0-Windows.exe` (portable, 150.9 MB)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.12.0-Setup.exe    1dc6baee9990f83dfc9b4b7910c44996234efae49bf1570c9fd457b90a048baa
Syrudas-1.12.0-Windows.exe  a58ae39ba64832c4a6a77e1a9d9a4f16605d3c591a5497ee0c1cd98dfb6a4216
```

## Verification

This release was verified with the full test battery: static analysis and type checks, 101 unit tests, the production integration suite (project round-trips including game layers and VOD routing, remote API contract, sandboxed browser sources, keyframe-aligned replay export), the native hardware suite — real NVENC encodes with strict decode, forced-destination-disconnect recovery, MKV/FLV/MP4 recording finalization, and simultaneous recording + streaming — and the complete game-capture matrix: windowed, borderless, and exclusive-fullscreen targets captured in both targeted and any-fullscreen modes, including window-title drift and program-name fallback cases. Sleep/wake, physical device removal, GPU reset, and other hardware/driver combinations remain untested territory.