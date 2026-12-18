import { Check, CircleHelp, Lock, MonitorUp, Radio, Square } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import type { Destination, EncoderSettings } from '../types/studio'
import type { NativeInfo, NativeStatus } from '../types/native'
import { destinationHealthLabel, formatBitrate } from '../destinationHealth'
import { resolveStreamCodec, clampToPlatformProfile, getPlatformAdjustments } from '../platformProfiles'
import { effectiveEncoder } from '../encoderGroups'

interface StreamPreflightProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  encoder: EncoderSettings
  destinations: Destination[]
  compatibilityIssues: string[]
  streamKeys: Record<string, string>
  onKeyChange: (id: string, value: string) => void
  microphoneConnected: boolean
  encoderSupport: boolean
  nativeAvailable: boolean
  nativeInfo: NativeInfo | null
  nativeStatus: NativeStatus
  nativeBusy: boolean
  nativeLive: boolean
  localRecording: boolean
  onManage: () => void
  onRecord: () => void
  onGoLive: () => Promise<void>
  onStop: () => Promise<void>
}

export function StreamPreflight(props: StreamPreflightProps) {
  const { open, onOpenChange, encoder, destinations, compatibilityIssues, streamKeys, onKeyChange, microphoneConnected, encoderSupport, nativeAvailable, nativeInfo, nativeStatus, nativeBusy, nativeLive, localRecording, onManage, onRecord, onGoLive, onStop } = props
  const missingKeys = destinations.filter((item) => !streamKeys[item.id]?.trim())
  // The GPU that will run the encode session, plus its probed codec support.
  const gpuId = encoder.videoEncoder === 'auto' ? nativeInfo?.recommended : encoder.videoEncoder
  const gpu = nativeInfo?.encoders.find((item) => item.id === gpuId)
  const codecCapabilities = { hevc: Boolean(gpu?.hevc), av1: Boolean(gpu?.av1) }
  // Sessions auto-clamp to platform limits; the note keeps that transparent.
  const adjustments = getPlatformAdjustments(encoder, destinations)
  const effectiveBitrate = (item: Destination) => clampToPlatformProfile(effectiveEncoder(encoder, item.encoderOverride), item).settings.bitrate
  const upload = destinations.reduce((total, item) => total + effectiveBitrate(item), 0) || encoder.bitrate

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="emit-dialog preflight-dialog">
        <DialogHeader>
          <DialogTitle><Radio size={20} /> {nativeLive ? 'Native stream is live' : 'Multistream preflight'}</DialogTitle>
          <DialogDescription>{nativeLive ? 'FFmpeg is publishing your master program to every enabled destination.' : 'Review your master output, credentials, and destination budget.'}</DialogDescription>
        </DialogHeader>
        <div className="preflight-stats">
          <div><span>MASTER</span><b>{encoder.resolution.split('x')[1]}p{encoder.fps}</b></div>
          <div><span>OUTPUTS</span><b>{destinations.length}</b></div>
          <div><span>{nativeLive ? 'THROUGHPUT' : 'UPLOAD'}</span><b>{nativeLive ? formatBitrate(nativeStatus.bitrate) || 'Measuring' : `${upload} Mbps`}</b></div>
        </div>
        <div className="preflight-checks">
          <div><Check size={15} /><span>Program compositor — {encoder.resolution.replace('x', ' × ')} at {encoder.fps} FPS</span><b>READY</b></div>
          <div className={compatibilityIssues.length ? 'warning' : ''}>{compatibilityIssues.length ? <CircleHelp size={15} /> : <Check size={15} />}<span>{compatibilityIssues.length ? compatibilityIssues[0] : 'Enabled platform encoding profiles are compatible'}</span><b>{compatibilityIssues.length ? 'ACTION' : 'PASS'}</b></div>
          <div className={nativeAvailable ? '' : 'warning'}>{nativeAvailable ? <Check size={15} /> : <CircleHelp size={15} />}<span>{nativeAvailable ? 'Bundled FFmpeg native engine available' : 'Native Windows engine not detected'}</span><b>{nativeAvailable ? 'PASS' : 'NOTE'}</b></div>
          {nativeAvailable && <div className={gpu?.available ? '' : 'warning'}>{gpu?.available ? <Check size={15} /> : <CircleHelp size={15} />}<span>{gpu?.available ? `${gpu.name} — H.264 ✓ · HEVC ${gpu.hevc ? '✓' : '✗'} · AV1 ${gpu.av1 ? '✓' : '✗'}` : 'No supported GPU encoder detected'}</span><b>{gpu?.available ? 'GPU' : 'FAIL'}</b></div>}
          <div className={encoderSupport ? '' : 'warning'}>{encoderSupport ? <Check size={15} /> : <CircleHelp size={15} />}<span>{encoderSupport ? 'Browser capture encoder available' : 'Browser capture encoder unavailable'}</span><b>{encoderSupport ? 'PASS' : 'FAIL'}</b></div>
          <div className={microphoneConnected ? '' : 'warning'}>{microphoneConnected ? <Check size={15} /> : <CircleHelp size={15} />}<span>Microphone {microphoneConnected ? 'connected' : 'not connected (optional)'}</span><b>{microphoneConnected ? 'PASS' : 'NOTE'}</b></div>
          {nativeAvailable && <div className={missingKeys.length ? 'warning' : ''}>{missingKeys.length ? <CircleHelp size={15} /> : <Check size={15} />}<span>{missingKeys.length ? `${missingKeys.length} destination${missingKeys.length === 1 ? '' : 's'} missing a stream key` : 'All enabled destinations have session keys'}</span><b>{missingKeys.length ? 'ACTION' : 'PASS'}</b></div>}
          {adjustments.length > 0 && <div><Check size={15} /><span>Auto-adjusted to platform limits: {adjustments.join(' · ')}</span><b>AUTO</b></div>}
        </div>
        <div className="preflight-destinations">
          {destinations.length ? destinations.map((item) => {
            const health = nativeStatus.destinationHealth?.find((output) => output.id === item.id)
            const resolvedCodec = resolveStreamCodec(item, item.encoderOverride?.streamCodec, codecCapabilities)
            return (
              <div key={item.id}>
                <span className="platform-mark" style={{ color: item.color }}>{item.name[0]}</span>
                <div className="destination-key">
                  <b>{item.name}</b>
                  {health && <small className={`destination-health ${health.state}`}>{destinationHealthLabel(health)}</small>}
                  {nativeAvailable && <input type="password" value={streamKeys[item.id] ?? ''} onChange={(event) => onKeyChange(item.id, event.target.value)} placeholder={nativeLive ? 'Session key protected' : 'Paste stream key'} disabled={nativeLive || nativeBusy} autoComplete="off" aria-label={`${item.name} stream key`} />}
                </div>
                {nativeAvailable && streamKeys[item.id] && <Check className="key-ready" size={14} />}
                <span>{resolvedCodec} · {effectiveBitrate(item)} Mbps</span>
              </div>
            )
          }) : <p>No destinations enabled. Turn on at least one output in the Outputs tab.</p>}
        </div>
        {nativeStatus.state === 'error' && <div className="dialog-note stream-error"><CircleHelp size={16} /><p>{nativeStatus.message}</p></div>}
        {nativeLive && <div className="native-live-metrics"><span><i /> LIVE</span><b>{nativeStatus.encoderName ?? 'Native encoder'}</b><b>{nativeStatus.fps ?? encoder.fps} FPS</b><b>{nativeStatus.speed ?? 1}× realtime</b><b>{nativeStatus.frame?.toLocaleString() ?? '—'} frames</b></div>}
        <div className="dialog-note">
          {nativeAvailable ? <Lock size={16} /> : <MonitorUp size={16} />}
          <p>{nativeAvailable ? 'GPU encode sessions feed independent copy-only destination workers. Keys remain in memory and are cleared when the stream stops.' : 'The browser build can record this program now. Open the Windows app to publish with the bundled native RTMP engine.'}</p>
        </div>
        <DialogFooter>
          <button className="secondary-action" onClick={onManage}>Manage outputs</button>
          {nativeAvailable ? nativeLive ? (
            <button className="primary-action stop-stream" onClick={() => void onStop()}><Square size={13} fill="currentColor" /> Stop stream</button>
          ) : (
            <button className="primary-action" disabled={nativeBusy} onClick={() => void onGoLive()}><Radio size={15} /> {nativeStatus.state === 'starting' ? 'Starting…' : nativeStatus.state === 'stopping' ? 'Stopping…' : 'Go live'}</button>
          ) : (
            <button className="primary-action" disabled={localRecording} onClick={onRecord}><span className="record-dot" /> Record program locally</button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
