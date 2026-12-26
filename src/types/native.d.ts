import type { CaptureDevice, EncoderSettings } from './studio'

export interface NativeDestination {
  id: string
  name: string
  serverUrl: string
  streamKey: string
  /** Publish the session's second audio track (clean VOD feed) to this destination — Twitch only. */
  vodTrack?: boolean
}

export type NativeEncoderId = 'auto' | 'nvenc' | 'amf' | 'qsv'
export type NativeQualityPreset = 'quality' | 'balanced' | 'low-latency'
export type DestinationHealthState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'offline' | 'stopping' | 'stopped'
export type RecordingFormat = 'mkv' | 'flv' | 'mp4'

export interface DestinationHealth {
  id: string
  name: string
  state: DestinationHealthState
  attempt: number
  kind?: 'rtmp' | 'file'
  format?: RecordingFormat
  bytes?: number
  lastError?: string
  nextRetryAt?: number
  fps?: number
  bitrate?: string
  speed?: number
}

export interface NativeEncoderCapability {
  id: Exclude<NativeEncoderId, 'auto'>
  name: string
  codec: string
  available: boolean
  /** Probed HEVC (H.265) hardware encode support — gates 'auto' codec choice for platforms that prefer HEVC. */
  hevc?: boolean
  /** Probed AV1 hardware encode support — gates 'auto' codec choice for platforms that prefer AV1 (YouTube). */
  av1?: boolean
  reason?: string
}

export interface NativeInfo {
  native: boolean
  platform: string
  encoder: string
  version: string
  recommended: Exclude<NativeEncoderId, 'auto'> | null
  encoders: NativeEncoderCapability[]
  /** The FFmpeg binary supports Enhanced-RTMP multitrack (FFmpeg 8.0+) — needed for Twitch Enhanced Broadcasting. */
  multitrack?: boolean
}

export interface NativeEncoderConfig {
  resolution: string
  fps: number
  bitrate: number
  audioBitrate: number
  hasAudio?: boolean
  autoReconnect: boolean
  videoEncoder: NativeEncoderId
  qualityPreset: NativeQualityPreset
  rateControl: 'CBR' | 'VBR'
  keyframeInterval: number
  destinations: NativeDestination[]
  /** Encode-session id for per-platform encoders; defaults to 'main'. */
  session?: string
  /** Twitch Enhanced Broadcasting: publish this ladder as one Enhanced-RTMP multitrack connection. */
  multitrack?: { tracks: Array<{ width: number; height: number; fps: number; bitrate: number }> }
  /** Stream video codec for this session; defaults to 'h264'. 'hevc'/'av1' require the selected encoder to have probed capable. */
  streamCodec?: 'h264' | 'hevc' | 'av1'
  /** NVENC encode preset; undefined follows the quality preset (p7/p5/p3). */
  nvencPreset?: 'p1' | 'p2' | 'p3' | 'p4' | 'p5' | 'p6' | 'p7'
  /** NVENC tuning: high quality, low latency, or ultra low latency. */
  tuning?: 'hq' | 'll' | 'ull'
  /** NVENC multipass rate control (two-pass = better quality per bit). */
  multipass?: 'disabled' | 'qres' | 'fullres'
  /** B-frames (0–4); NVENC/QSV/AMF. */
  bFrames?: number
  /** H.264/HEVC profile for the stream encode. */
  profile?: 'baseline' | 'main' | 'high'
  /** Carry a second audio track (clean VOD feed) on the session — the renderer feeds it via sendVodChunk. */
  vodTrack?: boolean
}

export interface RecordingSettings extends EncoderSettings {
  format: RecordingFormat
}

export interface NativeRecordingConfig extends Omit<NativeEncoderConfig, 'destinations'> {
  recordingToken: string
  format: RecordingFormat
}

export interface RecordingFile {
  state: 'idle' | 'starting' | 'connecting' | 'live' | 'stopping' | 'stopped' | 'error'
  path?: string
  format: RecordingFormat
  bytes: number
  message?: string
  finalized?: boolean
}

export interface NativeRecordingStatus {
  state: 'idle' | 'starting' | 'live' | 'stopping' | 'stopped' | 'error'
  message?: string
  path?: string
  bytes: number
  format: RecordingFormat
  finalized?: boolean
  recording?: RecordingFile
  frame?: number
  fps?: number
  bitrate?: string
  speed?: number
  encoderName?: string
}

export interface NativeStatus {
  state: 'idle' | 'starting' | 'live' | 'stopping' | 'stopped' | 'error'
  message?: string
  outputs?: string[]
  destinationHealth?: DestinationHealth[]
  frame?: number
  fps?: number
  bitrate?: string
  speed?: number
  code?: number
  signal?: string
  encoderId?: Exclude<NativeEncoderId, 'auto'>
  encoderName?: string
  hardware?: boolean
  qualityPreset?: NativeQualityPreset
  rateControl?: 'CBR' | 'VBR'
  keyframeInterval?: number
  /** Active stream video codec for this session. */
  streamCodec?: string
  /** Which encode session produced this status (per-platform encoders). */
  session?: string
}

interface NativeResult {
  ok: boolean
  error?: string
  canceled?: boolean
  pid?: number
  outputs?: string[]
  encoderId?: Exclude<NativeEncoderId, 'auto'>
  encoderName?: string
  hardware?: boolean
  recording?: RecordingFile
}

interface RecordingSelection extends NativeResult {
  token?: string
  path?: string
  format?: RecordingFormat
}

interface SyrudasNativeBridge {
  getInfo: () => Promise<NativeInfo>
  start: (config: NativeEncoderConfig) => Promise<NativeResult>
  sendChunk: (chunk: ArrayBuffer, session?: string) => Promise<NativeResult>
  sendVodChunk: (chunk: ArrayBuffer, session?: string) => Promise<NativeResult>
  stop: (session?: string) => Promise<NativeResult>
  reconnectDestination: (id: string, session?: string) => Promise<NativeResult>
  startVertical: (config: NativeEncoderConfig) => Promise<NativeResult>
  sendVerticalChunk: (chunk: ArrayBuffer) => Promise<NativeResult>
  stopVertical: () => Promise<NativeResult>
  reconnectVerticalDestination: (id: string) => Promise<NativeResult>
  onVerticalStatus: (listener: (status: NativeStatus) => void) => () => void
  chooseRecordingFile: (options?: { format?: RecordingFormat; manual?: boolean }) => Promise<RecordingSelection>
  getRecordingFolder: () => Promise<NativeResult & { folder?: string }>
  setRecordingFolder: () => Promise<NativeResult & { folder?: string; canceled?: boolean }>
  startRecording: (config: NativeRecordingConfig) => Promise<NativeResult>
  sendRecordingChunk: (chunk: ArrayBuffer) => Promise<NativeResult>
  sendRecordingVodChunk: (chunk: ArrayBuffer) => Promise<NativeResult>
  stopRecording: () => Promise<NativeResult>
  revealRecording: (path?: string) => Promise<NativeResult>
  saveReplay: (chunk: ArrayBuffer, durationSeconds: number) => Promise<NativeResult & { path?: string }>
  connectTwitch: (config: { channel: string; login: string; token: string }) => Promise<NativeResult>
  disconnectTwitch: () => Promise<NativeResult>
  connectYoutube: (config: { token: string; videoId?: string }) => Promise<NativeResult>
  disconnectYoutube: () => Promise<NativeResult>
  connectTwitchAlerts: (config: { token: string; clientId: string; broadcasterId: string }) => Promise<NativeResult>
  disconnectTwitchAlerts: () => Promise<NativeResult>
  onAlertStatus: (listener: (status: { platform: string; state: string; detail?: string }) => void) => () => void
  updateTwitchChannel: (config: { token: string; clientId: string; broadcasterId: string; title: string; gameId: string }) => Promise<NativeResult & { message?: string }>
  onPlatformStatus: (listener: (status: import('./platform').PlatformConnection) => void) => () => void
  onChatMessage: (listener: (message: import('./platform').ChatMessage) => void) => () => void
  onChatAlert: (listener: (message: import('./platform').ChatMessage) => void) => () => void
  openBrowserSource: (config: { id: string; url: string }) => Promise<NativeResult>
  closeBrowserSource: (id: string) => Promise<NativeResult>
  onBrowserFrame: (listener: (frame: { id: string; width: number; height: number; image: ArrayBuffer }) => void) => () => void
  onBrowserError: (listener: (error: { id: string; error: string }) => void) => () => void
  exportProject: (content: string) => Promise<NativeResult & { path?: string }>
  importProject: () => Promise<NativeResult & { path?: string; content?: string; assets?: Record<string, { name: string; mime: string; data: string }> }>
  startRemote: () => Promise<NativeResult & { url?: string; token?: string }>
  stopRemote: () => Promise<NativeResult>
  sendRemoteEvent: (type: string, data?: Record<string, unknown>) => void
  copyText: (value: string) => Promise<NativeResult>
  openExternal: (url: string) => Promise<NativeResult>
  onRemoteCommand: (listener: (command: { id: string; action: string; payload: { sceneId?: string; canvas?: 'main' | 'vertical'; sourceId?: string; layerId?: string; visible?: boolean; volume?: number; mixMain?: boolean; mixVertical?: boolean } }, respond: (result: unknown) => void) => void) => () => void
  getCaptureSources: () => Promise<CaptureDevice[]>
  selectCaptureSource: (id: string) => Promise<NativeResult>
  updateHotkeys: (config: Record<string, string>) => Promise<NativeResult & { failures?: string[] }>
  onHotkey: (listener: (action: string) => void) => () => void
  onStatus: (listener: (status: NativeStatus) => void) => () => void
  onRecordingStatus: (listener: (status: NativeRecordingStatus) => void) => () => void
  gameCaptureAvailable: () => Promise<{ ok: boolean; available?: boolean }>
  startGameCapture: (config: { id: string; title?: string; exe?: string; anyFullscreen?: boolean }) => Promise<NativeResult & { id?: string }>
  stopGameCapture: (id: string) => Promise<NativeResult>
  onGameCaptureStatus: (listener: (status: GameCaptureStatus) => void) => () => void
  onGameFrame: (listener: (frame: GameCaptureFrame) => void) => () => void
  appAudioAvailable: () => Promise<{ ok: boolean; available?: boolean }>
  listAppAudioSessions: () => Promise<{ ok: boolean; sessions?: AppAudioSession[]; error?: string }>
  startAppAudio: (config: { id: string; pid: number }) => Promise<NativeResult & { id?: string }>
  stopAppAudio: (id: string) => Promise<NativeResult>
  onAppAudioStatus: (listener: (status: AppAudioStatus) => void) => () => void
  onAppAudioPcm: (listener: (packet: AppAudioPcm) => void) => () => void
  virtualCameraAvailable: () => Promise<{ ok: boolean; available?: boolean }>
  virtualCameraInstalled: () => Promise<{ ok: boolean; installed?: boolean }>
  installVirtualCamera: () => Promise<NativeResult>
  uninstallVirtualCamera: () => Promise<NativeResult>
  startVirtualCamera: (config: { width: number; height: number; fps: number }) => Promise<NativeResult>
  stopVirtualCamera: () => Promise<NativeResult>
  sendVirtualCameraFrame: (frame: VirtualCameraFrame) => void
  onVirtualCameraStatus: (listener: (status: VirtualCameraStatus) => void) => () => void
  /** Freeze diagnostics: forward a renderer log entry to the main-process diagnostics.log. */
  diagLog: (entry: { source: string; message: string; data?: Record<string, unknown> }) => void
}

export interface AppAudioSession {
  pid: number
  name: string
  exe: string
  active: boolean
}

export interface AppAudioStatus {
  id: string
  state: string
  message?: string
}

export interface AppAudioPcm {
  id: string
  /** Interleaved float32 stereo PCM at 48 kHz (arrives as Uint8Array over IPC). */
  data: ArrayBuffer | Uint8Array
}

export interface VirtualCameraStatus {
  state: string
  message?: string
  width?: number
  height?: number
  frames?: number
}

export interface VirtualCameraFrame {
  width: number
  height: number
  /** Pixel format of `data`: 'NV12' (1.5 bpp) or 'RGBA' | 'BGRA' | 'BGRX' | 'RGBX' (4 bpp). Defaults to NV12. */
  format?: string
  timestamp: number
  /** Raw frame payload: NV12 (Y plane + interleaved UV) or packed RGB-family pixels. */
  data: ArrayBuffer
}

export interface GameCaptureStatus {
  id: string
  state: string
  message?: string
  frames?: number
  detail?: Record<string, unknown>
}

export interface GameCaptureFrame {
  id: string
  width: number
  height: number
  /** NV12 payload (Y plane followed by interleaved UV plane). */
  data: Uint8Array
}

declare global {
  interface Window {
    syrudasNative?: SyrudasNativeBridge
  }
}

export {}
