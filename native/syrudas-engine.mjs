const qualitySettings = {
  quality: { preset: 'slow', crf: 16 },
  balanced: { preset: 'medium', crf: 20 },
  'low-latency': { preset: 'veryfast', crf: 23 },
}

// Syrudas Engine owns the encoding-session policy. The open-source x264 library
// performs H.264 compression; optional hardware encoders live in encoders.mjs.
export function createSyrudasEngine({ qualityPreset, rateControl, keyframeInterval, bitrate, fps } = {}) {
  const quality = Object.hasOwn(qualitySettings, qualityPreset) ? qualityPreset : 'quality'
  const rate = rateControl === 'CBR' || rateControl === 'VBR' ? rateControl : 'VBR'
  const interval = Math.max(1, Math.min(4, Math.round(Number(keyframeInterval) || 2)))
  const framesPerSecond = fps === 60 ? 60 : 30
  const targetMbps = Math.max(2, Math.min(80, Number(bitrate) || 12))
  const gop = framesPerSecond * interval
  const settings = qualitySettings[quality]
  const args = [
    '-c:v', 'libx264', '-preset', settings.preset,
    '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-r', String(framesPerSecond), '-g', String(gop),
    '-keyint_min', String(gop), '-sc_threshold', '0', '-x264-params', 'repeat-headers=1',
    ...(quality === 'low-latency' ? ['-tune', 'zerolatency'] : []),
  ]

  if (rate === 'CBR') {
    args.push('-b:v', `${targetMbps}M`, '-maxrate', `${targetMbps}M`, '-bufsize', `${targetMbps * 2}M`)
  } else {
    args.push('-crf', String(settings.crf), '-maxrate', `${targetMbps * 1.5}M`, '-bufsize', `${targetMbps * 3}M`)
  }

  return {
    encoderId: 'cpu',
    encoderName: 'Syrudas Engine · x264',
    hardware: false,
    qualityPreset: quality,
    rateControl: rate,
    keyframeInterval: interval,
    gop,
    args,
  }
}
