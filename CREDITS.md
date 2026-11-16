# Credits

## Visual assets

- `public/broadcast-arena.jpg` — Unsplash image, photo ID `1542751371-adc38448a05e`, retrieved from `https://images.unsplash.com/photo-1542751371-adc38448a05e`. Used under the Unsplash License: `https://unsplash.com/license`.

## Fonts

- Manrope — distributed by `@fontsource/manrope`, SIL Open Font License.
- DM Mono — distributed by `@fontsource/dm-mono`, SIL Open Font License.

## Interface and runtime

- React — MIT License.
- Vite — MIT License.
- Tailwind CSS — MIT License.
- shadcn/ui and Radix UI primitives — MIT License.
- Lucide icons — ISC License.
- Sonner — MIT License.
- Electron — MIT License; Electron and Chromium license texts are retained in the packaged application.
- `ffmpeg-static` — GPL-3.0-or-later, distributing FFmpeg 6.1.1. The bundled Windows FFmpeg build and package include GNU GPL version 3 license texts.
- FFmpeg — the bundled Windows build is distributed under GNU GPL version 3; its license is included as `ffmpeg.exe.LICENSE` beside the unpacked binary.
- x264 — the bundled GPL FFmpeg build may include this library, but current Syrudas builds do not select software encoding.

## Legacy encoder source notices

These components remain attributed in the source repository but are not used in current hardware-only builds:

- DX12VideoEncoding — D3D12 encoder foundation by Artem Suprunov, MIT License.
- Gallium H.264 bitstream builder — Microsoft Corporation, MIT License.
- DirectX 12 helper headers — Microsoft Corporation, MIT License. Notices are included in `native/emit-gpu/THIRD-PARTY-NOTICES.txt`.

No external media requests are required at runtime; the scene image and fonts are bundled locally.
