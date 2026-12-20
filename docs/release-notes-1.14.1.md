# Syrudas 1.14.1 — Release Notes

**Release date:** December 20, 2026
**Type:** Fix — stopping a recording can no longer freeze the app

## Headline

**Pressing Stop on a recording could wedge the whole app on "Finalizing…" — buttons dead, only a restart helped. That path is now bounded at every layer and cannot hang.**

What happened: the encoder's exit cleanup ran in a fire-and-forget promise chain whose final step released the Stop request. If any cleanup step failed or stalled before that final step, the release never happened — the UI waited forever on a promise that could never resolve. Nothing visibly crashed; the app just slowly stopped responding to Record/Stop.

## What's fixed

- **The exit path now always settles** — cleanup runs inside a guaranteed-release wrapper, so no failure during finalization can leave Stop hanging.
- **A hard ceiling at every layer** (25 s engine teardown → 30 s IPC → 35 s UI recovery). Even in a pathological stall, buttons come back and a clear message appears: *"Stopping the recording took too long — check the recording folder before closing Syrudas."* The app is usable again without a restart.
- Same protection on **stream stop** and **vertical stream stop**, so no output type can wedge the UI.
- **Stopping before the first frame** now says *"The recording stopped before any frames were captured"* instead of a scary "Something went wrong" — there was never footage at risk.
- **Diagnostics write line-by-line now.** Previously a freeze swallowed the buffered breadcrumbs you'd most want (including the recording's own start line). Every log line lands on disk the moment it happens — the next report is self-explanatory.

## Verification

A new stop-stress suite (`native/test-stop-stress.mjs`, now part of `npm run test:native`) hammers the exact reported scenario against real hardware encodes and **fails loudly rather than hanging** if any stop pattern ever wedges again:

- Stop immediately after start (no frames) — resolves instantly with an honest verdict
- Two **concurrent** Stop calls (double-click / hotkey + click) — both resolve, file finalizes with real bytes
- Stop racing in-flight frame writes — resolves; either real bytes or an honest early-stop message
- Rapid **stop → immediate restart** on the same encoder — both recordings finalize

All pass; type checks, lint, and the full unit battery are clean.

## Do I need this update?

Yes, if you record — or if 1.14.0 ever froze on you at any point.

## Upgrading

1. Download from the **Syrudas Studio** GitHub releases page or Drive folder:
   - `Syrudas-1.14.1-Setup.exe` (installer), or
   - `Syrudas-1.14.1-Windows.exe` (portable)
2. Installer: run it — it installs over the previous version. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.14.1-Setup.exe    31aae96528d69067ca6d253e3569a11e7efff67fbb819ef019bd9cab43c3e037
Syrudas-1.14.1-Windows.exe  972b1b12c6a85b914c26d2486aa748d2e903e86a115ac4d86a911f6f85b57635
```