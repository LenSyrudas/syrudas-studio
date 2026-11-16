import type { EncoderSettings } from './types/studio'

export function normalizeHardwareEncoder(value: unknown): EncoderSettings['videoEncoder'] {
  return ['nvenc', 'amf', 'qsv'].includes(String(value)) ? value as EncoderSettings['videoEncoder'] : 'auto'
}

export function normalizeStreamCodec(value: unknown): EncoderSettings['streamCodec'] {
  if (['HEVC', 'H.265', 'hevc', 'h265'].includes(String(value))) return 'HEVC'
  if (['AV1', 'av1', 'AV01'].includes(String(value))) return 'AV1'
  return 'H.264'
}

export function withHardwareEncoding<T extends EncoderSettings>(settings: T): T {
  return { ...settings, videoEncoder: normalizeHardwareEncoder(settings.videoEncoder), streamCodec: normalizeStreamCodec(settings.streamCodec), rateControl: 'CBR' }
}
