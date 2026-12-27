# Syrudas 1.16.1 — Release Notes

**Release date:** December 27, 2026
**Type:** Hotfix — blank screen after updating to 1.16.0

## Root cause

The new "Listen on" output selector included a **"System default output"** option with an empty-string value. Radix UI's Select **rejects any `Select.Item` whose value is `""`**, throwing during the very first render and taking the whole window with it:

```
Uncaught Error: A <Select.Item /> must have a value prop that is not an empty string.
```

## Fix

The default option now uses a sentinel value (`__os-default__`). Choosing it maps back to the actual system default device; every other option is untouched.

If you haven't updated yet: 1.16.0 won't launch reliably with a device already chosen — skip it and use 1.16.1. Your scenes, sources, destinations, settings are preserved either way.

## Verification

Full battery 111/111 and type/lint clean on the rebuilt package; smoke-tested on the packaged app.

## Upgrading

1. Download from this release's assets:
   - `Syrudas-1.16.1-Setup.exe` (installer), or
   - `Syrudas-1.16.1-Windows.exe` (portable)
2. Installer: run it — recommended over 1.16.0, which had the launcher crash. Portable: replace your old exe.
3. Your scenes, sources, destinations, rules, and settings are all preserved.

## Checksums (SHA-256)

```
Syrudas-1.16.1-Setup.exe    5c423b5b796938bdc4d0204425b3684c078ac15f0d4208f1e6e4169163511a32
Syrudas-1.16.1-Windows.exe  d0f89e7c6e04f6a2f82a3625c3ae58cba6ebfa1a75fefccf94db3dddec4ed2ca
```