import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

// Priority is deliberate: use the first passing vendor probe, never a custom
// software or D3D12 encoding session.
const definitions = [
  { id: 'nvenc', name: 'NVIDIA NVENC', codec: 'h264_nvenc', probe: ['-c:v', 'h264_nvenc', '-preset', 'p5'], hevcProbe: ['-c:v', 'hevc_nvenc', '-preset', 'p5'], av1Probe: ['-c:v', 'av1_nvenc', '-preset', 'p5'] },
  { id: 'amf', name: 'AMD AMF', codec: 'h264_amf', probe: ['-c:v', 'h264_amf', '-quality', 'quality'], hevcProbe: ['-c:v', 'hevc_amf', '-quality', 'quality'], av1Probe: ['-c:v', 'av1_amf', '-quality', 'quality'] },
  { id: 'qsv', name: 'Intel Quick Sync', codec: 'h264_qsv', probe: ['-c:v', 'h264_qsv', '-preset', 'medium'], hevcProbe: ['-c:v', 'hevc_qsv', '-preset', 'medium'], av1Probe: ['-c:v', 'av1_qsv', '-preset', 'medium'] },
]

async function probe(executable, definition) {
  const run = async (args) => {
    try {
      await exec(executable, [
        '-hide_banner', '-loglevel', 'error', '-nostdin',
        '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '0.25',
        ...args, '-pix_fmt', 'yuv420p', '-b:v', '2M', '-f', 'null', '-',
      ], { timeout: 5000, windowsHide: true, maxBuffer: 256 * 1024 })
      return true
    } catch {
      return false
    }
  }
  const available = await run(definition.probe)
  if (!available) return { ...definition, available: false, hevc: false, av1: false, reason: 'Hardware or driver probe failed' }
  // HEVC/AV1 capability is probed separately: some driver/GPU combos expose
  // H.264 hardware encoding but not the newer codecs, and 'auto' codec choice
  // depends on these (e.g. AV1 NVENC needs RTX 40-series or newer).
  const [hevc, av1] = await Promise.all([run(definition.hevcProbe), run(definition.av1Probe)])
  return { ...definition, available: true, hevc, av1 }
}

export async function probeEncoders(executable) {
  const encoders = await Promise.all(definitions.map((definition) => probe(executable, definition)))
  const recommended = encoders.find((item) => item.available)?.id ?? null
  return { encoders: encoders.map(({ probe: _probe, hevcProbe: _hevcProbe, av1Probe: _av1Probe, ...item }) => item), recommended, multitrack: await probeMultitrack(executable) }
}

/**
 * Multitrack FLV (several quality encodes over one connection, used by Twitch
 * Enhanced Broadcasting, and the Twitch VOD audio track) is written
 * automatically by upstream FFmpeg 8.0+; older builds reject a second video
 * stream outright. Probe the muxer's behavior rather than its help text.
 */
async function probeMultitrack(executable) {
  try {
    await exec(executable, [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=15',
      '-filter_complex', '[0:v]split=2[mta][mtb]',
      // Legacy codecs (flv1) are refused on extended tracks — probe with H.264.
      '-map', '[mta]', '-map', '[mtb]', '-c:v', 'libx264', '-preset', 'ultrafast', '-t', '0.2',
      '-f', 'flv', process.platform === 'win32' ? 'NUL' : '/dev/null',
    ], { timeout: 8000, windowsHide: true, maxBuffer: 256 * 1024 })
    return true
  } catch {
    return false
  }
}

export function selectEncoder(capabilities, requested) {
  // Older projects may still contain our retired custom backend IDs.
  const automatic = !requested || requested === 'auto' || requested === 'cpu' || requested === 'emit-gpu'
  const id = automatic ? capabilities.recommended : requested
  if (automatic && !id) throw new Error('No supported hardware encoder was detected. Install or enable an NVIDIA, AMD, or Intel GPU and update its driver.')
  const selected = capabilities.encoders.find((item) => item.id === id)
  if (!selected) throw new Error('Choose Auto, NVIDIA NVENC, AMD AMF, or Intel Quick Sync')
  if (!selected.available) throw new Error(`${selected.name} is unavailable on this PC. Choose Auto or update the GPU driver.`)
  return selected
}

/**
 * Advanced hardware-encode tuning. NVENC honors everything; QSV/AMF take the
 * profile and B-frames only (their quality mapping stays on the named preset).
 */
function advancedArguments(encoderId, codec, advanced) {
  if (!advanced) return []
  const hevc = codec === 'hevc'
  const av1 = codec === 'av1'
  const args = []
  // Profile only applies to H.264/HEVC; AV1 profile pinning is not portable.
  if (!av1 && ['baseline', 'main', 'high'].includes(advanced.profile)) {
    if (hevc && advanced.profile === 'high') args.push('-profile:v', 'main')
    else args.push('-profile:v', advanced.profile)
  }
  const bFrames = Number(advanced.bFrames)
  if (Number.isInteger(bFrames) && bFrames >= 0 && bFrames <= 4) args.push('-bf', String(bFrames))
  if (encoderId === 'nvenc') {
    if (['hq', 'll', 'ull'].includes(advanced.tuning)) args.push('-tune', advanced.tuning)
    if (['disabled', 'qres', 'fullres'].includes(advanced.multipass)) args.push('-multipass', advanced.multipass)
  }
  return args
}

export function videoArguments(encoderId, qualityPreset, codec = 'h264', advanced) {
  const preset = ['quality', 'balanced', 'low-latency'].includes(qualityPreset) ? qualityPreset : 'quality'
  const hevc = codec === 'hevc'
  const av1 = codec === 'av1'
  // Local recordings are file outputs: quality-based rate control (the OBS
  // pattern) instead of streaming CBR. A streaming-grade CBR bitrate starves
  // on full-motion gameplay and the picture smears ("ghosting"). Bitrate
  // options (-b:v/-maxrate/-bufsize) are omitted in record mode.
  const recording = advanced?.recording === true
  // AV1 has no profile/pix-fmt pinning across vendors; HEVC uses main profile.
  const explicitProfile = !av1 && ['baseline', 'main', 'high'].includes(advanced?.profile)
  const profileArgs = av1 || explicitProfile ? [] : ['-profile:v', hevc ? 'main' : 'high']
  const extra = advancedArguments(encoderId, codec, advanced)
  if (encoderId === 'nvenc') {
    const nvencPreset = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'].includes(advanced?.nvencPreset)
      ? advanced.nvencPreset
      : preset === 'quality' ? 'p7' : preset === 'balanced' ? 'p5' : 'p3'
    if (recording) {
      return [
        '-c:v', av1 ? 'av1_nvenc' : hevc ? 'hevc_nvenc' : 'h264_nvenc', '-preset', nvencPreset,
        ...profileArgs, '-pix_fmt', 'yuv420p', '-rc', 'vbr', '-cq', '20', '-b:v', '0',
        ...(!advanced?.tuning ? ['-tune', 'hq'] : []),
        ...extra,
      ]
    }
    return [
      '-c:v', av1 ? 'av1_nvenc' : hevc ? 'hevc_nvenc' : 'h264_nvenc', '-preset', nvencPreset,
      ...profileArgs, '-pix_fmt', 'yuv420p', '-rc', 'cbr',
      // Default tuning follows the quality preset; an explicit choice wins.
      ...(!advanced?.tuning && preset === 'low-latency' ? ['-tune', 'll'] : []),
      ...extra,
    ]
  }
  if (encoderId === 'amf') {
    if (recording) {
      return [
        '-c:v', av1 ? 'av1_amf' : hevc ? 'hevc_amf' : 'h264_amf', '-quality', preset === 'quality' ? 'quality' : 'balanced',
        ...profileArgs, '-pix_fmt', 'yuv420p', '-rc', 'qvbr', '-qvbr_quality_level', '20',
        ...extra,
      ]
    }
    return [
      '-c:v', av1 ? 'av1_amf' : hevc ? 'hevc_amf' : 'h264_amf', '-quality', preset === 'quality' ? 'quality' : preset === 'balanced' ? 'balanced' : 'speed',
      ...profileArgs, '-pix_fmt', 'yuv420p', '-rc', 'cbr',
      ...(preset === 'low-latency' ? ['-usage', 'lowlatency'] : []),
      ...extra,
    ]
  }
  if (encoderId === 'qsv') {
    if (recording) {
      return [
        '-c:v', av1 ? 'av1_qsv' : hevc ? 'hevc_qsv' : 'h264_qsv', '-preset', preset === 'quality' ? 'slow' : 'medium',
        ...profileArgs, '-pix_fmt', 'nv12', '-global_quality', '20',
        ...extra,
      ]
    }
    return [
      '-c:v', av1 ? 'av1_qsv' : hevc ? 'hevc_qsv' : 'h264_qsv', '-preset', preset === 'quality' ? 'slow' : preset === 'balanced' ? 'medium' : 'veryfast',
      ...profileArgs, '-pix_fmt', 'nv12',
      ...extra,
    ]
  }
  throw new Error('Choose NVIDIA NVENC, AMD AMF, or Intel Quick Sync')
}

/**
 * Per-track encoder options for a multitrack FLV output: every video option is
 * pinned to its stream index (`-c:v:1`, `-b:v:1`, …) so one FFmpeg process can
 * run several hardware encodes — the Twitch Enhanced Broadcasting ladder.
 */
export function videoArgumentsForTrack(encoderId, qualityPreset, trackIndex, codec = 'h264', advanced) {
  const args = videoArguments(encoderId, qualityPreset, codec, advanced)
  return args.map((value, index) => {
    if (index % 2 === 0 && value === '-c:v') return `-c:v:${trackIndex}`
    if (index % 2 === 0 && value === '-profile:v') return `-profile:v:${trackIndex}`
    if (index % 2 === 0 && value === '-pix_fmt') return `-pix_fmt:${trackIndex}`
    return value
  })
}

/**
 * Build the full multitrack output arguments (filter graph + per-track encode
 * options + multitrack FLV muxing) for an Enhanced Broadcasting session.
 * `tracks` is a ladder of { width, height, fps, bitrate } rungs; the first is
 * the source presentation. Audio is published once, shared by all rungs.
 */
export function multitrackArguments({ tracks, encoderId, qualityPreset, keyframeInterval, audioBitrate, advanced }) {
  if (!Array.isArray(tracks) || !tracks.length) throw new Error('Enhanced Broadcasting needs at least one encode')
  const split = tracks.map((_, index) => `[v${index}in]`).join('')
  const filters = [`[0:v]split=${tracks.length}${split}`, ...tracks.map((track, index) => `[v${index}in]scale=${track.width}:${track.height}[v${index}]`)]
  const args = ['-filter_complex', filters.join(';')]
  tracks.forEach((track, index) => {
    const bitrate = Math.max(1, Math.min(10, Number(track.bitrate) || 4))
    const fps = track.fps === 60 ? 60 : 30
    args.push(
      '-map', `[v${index}]`,
      ...videoArgumentsForTrack(encoderId, qualityPreset, index, 'h264', advanced),
      '-b:v:' + index, `${bitrate}M`, '-maxrate:v:' + index, `${bitrate}M`, '-bufsize:v:' + index, `${bitrate * 2}M`,
      '-r:v:' + index, String(fps), '-g:' + index, String(fps * Math.max(1, Math.min(4, keyframeInterval || 2))),
    )
  })
  args.push(
    '-map', '0:a:0?', '-c:a', 'aac', '-b:a', `${audioBitrate}k`, '-ar', '48000', '-ac', '2',
    '-flush_packets', '1',
  )
  return args
}
