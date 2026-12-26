import { Check, Clock3, FolderOpen, HardDrive, Radio, Save, Square, TriangleAlert } from 'lucide-react'
import type { useProductionRecording } from '../hooks/useProductionRecording'
import type { NativeEncoderId, RecordingFormat } from '../types/native'
import { labelFor, recordingStateLabels } from '../lib/statusLabels'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Slider } from './ui/slider'
import { Switch } from './ui/switch'

const time = (seconds: number) => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((value) => String(value).padStart(2, '0')).join(':')
const size = (bytes: number) => bytes >= 1_000_000_000 ? `${(bytes / 1_000_000_000).toFixed(2)} GB` : `${(bytes / 1_000_000).toFixed(1)} MB`

type RecordingController = ReturnType<typeof useProductionRecording>

export function RecordingPanel({ controller, nativeAvailable, encoders }: { controller: RecordingController; nativeAvailable: boolean; encoders: { id: string; name: string; available: boolean }[] }) {
  const { settings, setSettings, status, recording, busy } = controller
  const patch = <K extends keyof typeof settings>(key: K, value: (typeof settings)[K]) => setSettings((current) => ({ ...current, [key]: value }))
  return <>
    <section className="property-section recording-panel">
      <div className="panel-label"><span><Radio size={12} /> {nativeAvailable ? 'RECORDING' : 'BROWSER RECORDING'}</span><span className={status.state === 'error' ? 'diagnostic-warn' : 'diagnostic-ok'}>{status.state === 'error' ? <TriangleAlert size={12} /> : <Check size={12} />}{labelFor(recordingStateLabels, status.state)}</span></div>
      {status.state === 'error' && status.message && <p className="recording-error"><TriangleAlert size={13} /> {status.message}</p>}
      <div className="recording-live-row"><div><b>{time(controller.recordingElapsed)}</b><span>{size(status.bytes)} · {settings.resolution.replace('x', ' × ')} · {settings.fps} FPS</span></div><button className={recording ? 'stop' : ''} disabled={busy} onClick={recording ? controller.stopRecording : controller.startRecording}>{recording ? <Square size={13} /> : <span className="record-dot" />}{recording ? status.state === 'stopping' ? 'Finalizing…' : 'Stop' : 'Record'}</button></div>
      {status.path && <button className="recording-path" title={status.path} onClick={() => void controller.revealRecording(status.path)}><FolderOpen size={12} /><span>{status.path}</span></button>}
      {!nativeAvailable && <p className="setting-note">Browser fallback saves a WebM download. Native MKV/FLV/MP4 recording is available in the Windows app.</p>}
    </section>
    <section className="property-section">
      <div className="panel-label"><span>RECORDING SETTINGS</span></div>
      {nativeAvailable && <button className="recording-folder" title={controller.recordingFolder} onClick={() => void controller.chooseRecordingFolder()}><FolderOpen size={13} /><span>Folder: {controller.recordingFolder || 'Videos/Syrudas Recordings'} (change)</span></button>}
      <p className="setting-note">Record starts immediately on click — no save dialog. Files land in this folder with timestamped names.</p>
      <label className="select-field"><span>Format</span><Select value={settings.format} disabled={recording} onValueChange={(format: RecordingFormat) => patch('format', format)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="mkv">MKV · crash-safe recommended</SelectItem><SelectItem value="flv">FLV · crash-safe compatible</SelectItem><SelectItem value="mp4">MP4 · finalized on clean stop</SelectItem></SelectContent></Select></label>
      <label className="select-field"><span>Resolution</span><Select value={settings.resolution} disabled={recording} onValueChange={(resolution: typeof settings.resolution) => patch('resolution', resolution)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{['3840x2160', '2560x1440', '1920x1080', '1280x720'].map((value) => <SelectItem key={value} value={value}>{value.replace('x', ' × ')}</SelectItem>)}</SelectContent></Select></label>
      <div className="range-heading"><span>Recording bitrate</span><b>{settings.bitrate} <small>Mbps</small></b></div><Slider disabled={recording} value={[settings.bitrate]} min={4} max={80} onValueChange={([value]) => patch('bitrate', value)} />
      <label className="select-field"><span>Recording encoder</span><Select value={settings.videoEncoder} disabled={recording} onValueChange={(videoEncoder: NativeEncoderId) => patch('videoEncoder', videoEncoder)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Auto · NVIDIA / AMD / Intel</SelectItem>{encoders.map((item) => <SelectItem key={item.id} value={item.id} disabled={!item.available}>{item.name}{!item.available ? ' · unavailable' : ''}</SelectItem>)}</SelectContent></Select></label>
      <p className="setting-note">Recording has its own encoder session. It can run before, during, or after a live stream.</p>
    </section>
    <section className="property-section replay-panel">
      <div className="panel-label"><span><Clock3 size={12} /> INSTANT REPLAY</span><Switch aria-label="Enable replay buffer" checked={controller.replayEnabled} onCheckedChange={controller.setReplayEnabled} /></div>
      <p className="setting-note">A real rolling buffer keeps only recent timestamped program chunks. Nothing is saved until you choose Save replay.</p>
      <div className="replay-status"><HardDrive size={15} /><div><b>{controller.replayEnabled ? `${controller.replayBufferedSeconds}s buffered` : 'Buffer off'}</b><span>{size(controller.replayBytesUsed)} · {controller.replayDuration}s limit · 512 MB cap</span></div></div>
      <label className="select-field"><span>Replay duration</span><Select value={String(controller.replayDuration)} disabled={!controller.replayEnabled} onValueChange={(value) => controller.setReplayDuration(Number(value))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{[15, 30, 60, 120, 300].map((value) => <SelectItem key={value} value={String(value)}>{value} seconds</SelectItem>)}</SelectContent></Select></label>
      <button className="output-preflight replay-save" disabled={!controller.replayEnabled || controller.replaySaving || !controller.replayBufferedSeconds} onClick={() => void controller.saveReplay()}><Save size={14} />{controller.replaySaving ? 'Saving replay…' : 'Save replay'}</button>
    </section>
  </>
}
