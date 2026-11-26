# Third-Party Notices

Syrudas is proprietary software (see `LICENSE`). It includes and distributes
third-party components that remain the property of their respective owners
and are governed by their own licenses, not by the Syrudas license.

## FFmpeg

This application distributes a prebuilt FFmpeg executable
(`ffmpeg version 9.1-essentials_build-www.gyan.dev`).

- Copyright (c) 2000-2026 the FFmpeg developers
- Licensed under the GNU General Public License version 3 (GPL v3); the build
  was configured with `--enable-gpl --enable-version3` and includes
  GPL-licensed libraries such as libx264 and libx265.
- The FFmpeg binary is used by Syrudas as an external, separate process.
  Syrudas itself is not a derivative work of FFmpeg and remains proprietary.
- Full license text: ships alongside the binary as `ffmpeg.exe.LICENSE`
  (also available at https://www.gnu.org/licenses/gpl-3.0.txt).

### GPL source offer

The complete corresponding source code for the distributed FFmpeg build is
available free of charge from:

- FFmpeg project: https://ffmpeg.org/download.html (source archives)
- gyan.dev build sources: https://www.gyan.dev/ffmpeg/builds/ (source
  packages matching the distributed binaries)

If you obtained Syrudas and cannot retrieve the source from those links, the
source is also mirrored at https://github.com/FFmpeg/FFmpeg (release branch
`n9.1`). This written offer is valid for at least three years from the date
of distribution.

## Electron and Chromium

Syrudas embeds Electron and Chromium. Their license texts are retained
inside the packaged application (`LICENSES.chromium.html` and the Electron
license file in the install directory). Electron is MIT-licensed;
Chromium components are BSD/MIT/LGPL and other permissive licenses as
enumerated in that file.

## Other components

Fonts, icons, UI libraries, and visual assets used by Syrudas are credited
with their licenses in `CREDITS.md`, which is included in every
distribution.
