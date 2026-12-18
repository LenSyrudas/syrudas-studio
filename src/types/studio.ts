export type LayerType = 'camera' | 'screen' | 'text' | 'image' | 'chat' | 'timer' | 'shape' | 'media' | 'alert' | 'browser' | 'game'

export interface StudioLayer {
  id: string
  name: string
  type: LayerType
  x: number
  y: number
  width: number
  height: number
  rotation: number
  opacity: number
  visible: boolean
  locked: boolean
  sourceId?: string
  src?: string
  text?: string
  subtext?: string
  fontSize?: number
  textColor?: string
  backgroundColor?: string
  align?: 'left' | 'center' | 'right'
  fit?: 'cover' | 'contain' | 'fill'
  cropTop?: number
  cropRight?: number
  cropBottom?: number
  cropLeft?: number
  brightness?: number
  contrast?: number
  saturation?: number
  hue?: number
  blur?: number
  chromaKey?: boolean
  chromaColor?: string
  chromaSimilarity?: number
  loop?: boolean
  /** Game capture: exact window title to hook (exclusive-fullscreen capable). */
  gameTitle?: string
  /** Game capture: optional executable basename filter, e.g. "game.exe". */
  gameExe?: string
  /** Game capture: hook whichever fullscreen game is in front instead of a fixed window. */
  gameAnyFullscreen?: boolean
}

export interface RenderStats {
  fps: number
  renderedFrames: number
  lastFrameAt: number
}

export interface Scene {
  id: string
  name: string
  background: string
  backgroundImage?: string
  layers: StudioLayer[]
}

export type MediaSourceType = 'camera' | 'screen' | 'window' | 'microphone' | 'audio' | 'media' | 'app-audio'

export interface AudioFilterSettings {
  noiseSuppression: boolean
  echoCancellation: boolean
  autoGainControl: boolean
  gateEnabled: boolean
  gateThreshold: number
  compressorEnabled: boolean
  compressorThreshold: number
  compressorRatio: number
  eqLow: number
  eqMid: number
  eqHigh: number
  limiterEnabled: boolean
}

export interface MediaSource {
  id: string
  name: string
  type: MediaSourceType
  status: 'connected' | 'disconnected'
  stream?: MediaStream
  detail: string
  deviceId?: string
  captureId?: string
  /** Per-app audio: the captured process id (also mirrored in captureId). */
  appPid?: number
  /** Per-app audio: the process executable basename, for display. */
  appExe?: string
  objectUrl?: string
  volume: number
  muted: boolean
  monitor: boolean
  /** Feed the main 16:9 program mix (default true). */
  mixMain?: boolean
  /** Feed the vertical 9:16 program mix (default true) — Aitum-style audio splitting. */
  mixVertical?: boolean
  /** Feed the Twitch VOD / clean recording track (default true). Turn off for music Twitch should mute on VODs. */
  mixVod?: boolean
  filters: AudioFilterSettings
}

export interface CaptureDevice {
  id: string
  name: string
  kind: 'screen' | 'window' | 'camera' | 'audio'
  thumbnail?: string
  /** Application icon for window sources (native capture only). */
  appIcon?: string
  /** Owning executable basename for window sources, e.g. "game.exe" (native capture only). */
  exe?: string
}

export interface EncoderSettings {
  resolution: '3840x2160' | '2560x1440' | '1920x1080' | '1280x720'
  fps: 30 | 60
  codec: 'AV1' | 'VP9' | 'H.264'
  /**
   * Video codec for the native stream encode. 'H.264' is the universal default;
   * 'HEVC' (H.265) and 'AV1' are preferred automatically for platforms that
   * accept them (YouTube) when the selected GPU encoder probes capable.
   */
  streamCodec?: 'H.264' | 'HEVC' | 'AV1'
  bitrate: number
  audioBitrate: number
  keyframeInterval: number
  rateControl: 'CBR' | 'VBR'
  videoEncoder: 'auto' | 'nvenc' | 'amf' | 'qsv'
  qualityPreset: 'quality' | 'balanced' | 'low-latency'
  /** NVENC encode preset; undefined follows the quality preset (p7/p5/p3). */
  nvencPreset?: 'p1' | 'p2' | 'p3' | 'p4' | 'p5' | 'p6' | 'p7'
  /** NVENC tuning: high quality, low latency, or ultra low latency. */
  tuning?: 'hq' | 'll' | 'ull'
  /** NVENC multipass rate control (two-pass = better quality per bit). */
  multipass?: 'disabled' | 'qres' | 'fullres'
  /** B-frames (0–4); NVENC/QSV/AMF. Default 2 for streaming. */
  bFrames?: number
  /** H.264 profile for the stream encode. Default high. */
  profile?: 'baseline' | 'main' | 'high'
}

/** Per-destination encoder overrides. Omitted fields inherit the master encoder. */
export interface DestinationEncoderOverride {
  bitrate?: number
  audioBitrate?: number
  /** Landscape targets for the main track, portrait targets for the vertical track. */
  resolution?: EncoderSettings['resolution'] | '2160x3840' | '1440x2560' | '1080x1920' | '720x1280'
  fps?: 30 | 60
  /** GPU encoder vendor for this destination's session. 'auto' uses the detected GPU. */
  videoEncoder?: EncoderSettings['videoEncoder']
  /**
   * Stream video codec for this destination's session. 'auto' (or unset) follows
   * the platform's preference — AV1, then HEVC, for YouTube when the GPU probes
   * capable; H.264 everywhere else. Explicit choices spawn or join a matching
   * session and are validated against the platform's accepted codecs.
   */
  streamCodec?: 'auto' | 'H.264' | 'HEVC' | 'AV1'
}

export interface Destination {
  id: string
  name: string
  handle: string
  color: string
  enabled: boolean
  serverUrl: string
  /** Which canvas track feeds this destination. 'both' streams the horizontal and vertical tracks at once. Defaults to the main landscape canvas. */
  canvas?: 'main' | 'vertical' | 'both'
  /** Custom encoder settings for this destination — spawns or joins a dedicated encode session. */
  encoderOverride?: DestinationEncoderOverride
  /**
   * Custom audio mix for this destination (main track): a per-platform master
   * volume plus sources silenced only here — e.g. keep music on YouTube but
   * mute it on Twitch. A custom mix forces a dedicated encode session.
   */
  audioOverride?: DestinationAudioOverride
  /**
   * Twitch Enhanced Broadcasting (optional, Twitch destinations only): the
   * session encodes a quality ladder and publishes it as one Enhanced-RTMP
   * multitrack connection. Requires an FFmpeg 8.0+ binary (the bundled build
   * qualifies; see SYRUDAS_FFMPEG_PATH for overrides) and a Twitch account
   * where Enhanced Broadcasting is available.
   */
  enhancedBroadcasting?: boolean
}

/** Per-destination audio mix override. Omitted fields inherit the program mix. */
export interface DestinationAudioOverride {
  /** Master gain for this platform, 0–100 (default 100). */
  volume?: number
  /** Source ids silenced for this platform only (DMCA-safe muting). */
  mutedSources?: string[]
}

/** A named, user-saved output setup: encoder defaults plus per-destination routing and overrides. */
export interface OutputPreset {
  id: string
  name: string
  encoder: EncoderSettings
  destinations: Array<Pick<Destination, 'id' | 'enabled' | 'canvas' | 'serverUrl' | 'encoderOverride' | 'audioOverride' | 'enhancedBroadcasting'>>
}

export interface Recording {
  id: string
  name: string
  url?: string
  path?: string
  size: number
  duration: number
  createdAt: string
  extension: string
}
