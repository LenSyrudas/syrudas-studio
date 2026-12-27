import { useState } from 'react'
import { AudioLines, Mic, MonitorUp, Plus, SlidersHorizontal, Trash2, Volume2, VolumeX, Headphones } from 'lucide-react'
import { Slider } from './ui/slider'
import { Switch } from './ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import type { MediaSource } from '../types/studio'

/** Channel title: shows the source name; double-click to rename it in place. */
function ChannelName({ source, onUpdate }: { source: MediaSource; onUpdate: (id: string, patch: Partial<MediaSource>) => void }) {
  const [editing, setEditing] = useState(false)
  if (editing) {
    return <input
      className="channel-rename"
      autoFocus
      defaultValue={source.name}
      aria-label="Rename audio channel"
      onBlur={(event) => { const name = event.target.value.trim(); if (name) onUpdate(source.id, { name }); setEditing(false) }}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setEditing(false) }}
    />
  }
  return <b title={`${source.name} — double-click to rename`} onDoubleClick={() => setEditing(true)}>{source.name}</b>
}

interface AudioMixerProps {
  sources: MediaSource[]
  levels: Record<string, number>
  /** Playback devices for the local monitor path (unchanged for stream/record). */
  outputDevices?: { id: string; name: string }[]
  outputDeviceId?: string
  onOutputDeviceChange?: (id: string) => Promise<void> | void
  onAdd: () => void
  onUpdate: (id: string, patch: Partial<MediaSource>) => void
  onRemove: (id: string) => void
}

export function AudioMixer({ sources, levels, outputDevices, outputDeviceId, onOutputDeviceChange, onAdd, onUpdate, onRemove }: AudioMixerProps) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const audioSources = sources.filter((source) => source.stream?.getAudioTracks().length)

  return (
    <section className="mixer production-mixer" data-tour="mixer">
      <div className="mixer-heading"><div><AudioLines size={16} /><span>AUDIO</span><small>{audioSources.length} input{audioSources.length === 1 ? '' : 's'}</small></div><button onClick={onAdd}><Plus size={13} /> Add input</button></div>
      <div className="mixer-channels">
        {audioSources.map((source) => {
          const filters = source.filters
          return (
            <div className={`channel production-channel ${source.muted ? 'is-muted' : ''}`} key={source.id}>
              <div className="channel-title">{source.type === 'microphone' || source.type === 'audio' ? <Mic size={15} /> : source.type === 'app-audio' ? <AudioLines size={15} /> : <MonitorUp size={15} />}<div><ChannelName source={source} onUpdate={onUpdate} /><span>{source.muted ? 'Muted' : source.monitor ? 'Mix + monitor' : 'Program mix'}{source.detail ? ` · ${source.detail}` : ''}</span></div></div>
              <div className="meter" aria-label={`${source.name} level ${Math.round((levels[source.id] ?? 0) * 100)} percent`}><i style={{ transform: `scaleX(${Math.max(0.015, source.muted ? 0 : levels[source.id] ?? 0)})` }} /></div>
              <div className="volume-row"><span>{source.volume}</span><Slider value={[source.volume]} onValueChange={([value]) => onUpdate(source.id, { volume: value })} max={100} aria-label={`${source.name} volume`} /><button className={source.muted ? '' : 'connected'} aria-label={`${source.muted ? 'Unmute' : 'Mute'} ${source.name}`} onClick={() => onUpdate(source.id, { muted: !source.muted })}>{source.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}</button></div>
              <div className="channel-actions"><button className={source.monitor ? 'active' : ''} onClick={() => onUpdate(source.id, { monitor: !source.monitor })}><Headphones size={12} /> Monitor</button><button className={expanded === source.id ? 'active' : ''} onClick={() => setExpanded(expanded === source.id ? null : source.id)}><SlidersHorizontal size={12} /> Filters</button><button aria-label={`Remove ${source.name}`} onClick={() => onRemove(source.id)}><Trash2 size={12} /></button></div>
              <div className="channel-buses" title="Which mixes this source feeds — main 16:9 program, vertical 9:16, or the Twitch VOD track">
                <span>Feeds</span>
                <button className={source.mixMain !== false ? 'active' : ''} aria-label={`${source.name} in main mix`} onClick={() => onUpdate(source.id, { mixMain: source.mixMain === false })}>Main</button>
                <button className={source.mixVertical !== false ? 'active' : ''} aria-label={`${source.name} in vertical mix`} onClick={() => onUpdate(source.id, { mixVertical: source.mixVertical === false })}>9:16</button>
                <button className={source.mixVod !== false ? 'active' : ''} aria-label={`${source.name} in Twitch VOD track`} title="Off removes this source from the Twitch VOD track and the clean recording feed — for music Twitch would mute" onClick={() => onUpdate(source.id, { mixVod: source.mixVod === false })}>VOD</button>
              </div>
              {expanded === source.id && <div className="audio-filter-panel">
                <div className="filter-toggle-row"><span>Noise suppression</span><Switch checked={filters.noiseSuppression} onCheckedChange={(noiseSuppression) => onUpdate(source.id, { filters: { ...filters, noiseSuppression } })} /></div>
                <div className="filter-toggle-row"><span>Echo cancellation</span><Switch checked={filters.echoCancellation} onCheckedChange={(echoCancellation) => onUpdate(source.id, { filters: { ...filters, echoCancellation } })} /></div>
                <div className="filter-toggle-row"><span>Noise gate</span><Switch checked={filters.gateEnabled} onCheckedChange={(gateEnabled) => onUpdate(source.id, { filters: { ...filters, gateEnabled } })} /></div>
                {filters.gateEnabled && <label>Gate threshold <b>{filters.gateThreshold} dB</b><Slider value={[filters.gateThreshold]} min={-70} max={-10} step={1} onValueChange={([gateThreshold]) => onUpdate(source.id, { filters: { ...filters, gateThreshold } })} /></label>}
                <div className="filter-toggle-row"><span>Compressor</span><Switch checked={filters.compressorEnabled} onCheckedChange={(compressorEnabled) => onUpdate(source.id, { filters: { ...filters, compressorEnabled } })} /></div>
                {filters.compressorEnabled && <><label>Threshold <b>{filters.compressorThreshold} dB</b><Slider value={[filters.compressorThreshold]} min={-50} max={0} step={1} onValueChange={([compressorThreshold]) => onUpdate(source.id, { filters: { ...filters, compressorThreshold } })} /></label><label>Ratio <b>{filters.compressorRatio}:1</b><Slider value={[filters.compressorRatio]} min={1} max={20} step={1} onValueChange={([compressorRatio]) => onUpdate(source.id, { filters: { ...filters, compressorRatio } })} /></label></>}
                <div className="eq-grid"><label>Low <b>{filters.eqLow > 0 ? '+' : ''}{filters.eqLow}</b><Slider value={[filters.eqLow]} min={-12} max={12} onValueChange={([eqLow]) => onUpdate(source.id, { filters: { ...filters, eqLow } })} /></label><label>Mid <b>{filters.eqMid > 0 ? '+' : ''}{filters.eqMid}</b><Slider value={[filters.eqMid]} min={-12} max={12} onValueChange={([eqMid]) => onUpdate(source.id, { filters: { ...filters, eqMid } })} /></label><label>High <b>{filters.eqHigh > 0 ? '+' : ''}{filters.eqHigh}</b><Slider value={[filters.eqHigh]} min={-12} max={12} onValueChange={([eqHigh]) => onUpdate(source.id, { filters: { ...filters, eqHigh } })} /></label></div>
                <div className="filter-toggle-row"><span>Safety limiter</span><Switch checked={filters.limiterEnabled} onCheckedChange={(limiterEnabled) => onUpdate(source.id, { filters: { ...filters, limiterEnabled } })} /></div>
              </div>}
            </div>
          )
        })}
        {!audioSources.length && <button className="mixer-empty" onClick={onAdd}><Plus size={18} /><span>Add a microphone or display with audio</span></button>}
        {onOutputDeviceChange && outputDevices && outputDevices.length > 0 && <div className="mix-output mix-output-device" title="Hardware playback device for the Monitor switch on each source. Stream and recording mixes are unaffected."><Headphones size={12} /><span>Listen on</span><Select value={outputDeviceId ?? ''} onValueChange={(value) => void onOutputDeviceChange(value === '__os-default__' ? '' : value)}><SelectTrigger><SelectValue placeholder="System default output" /></SelectTrigger><SelectContent><SelectItem value="__os-default__">System default output</SelectItem>{outputDevices.map((device) => <SelectItem key={device.id} value={device.id}>{device.name}</SelectItem>)}</SelectContent></Select></div>}
        <div className="mix-output"><span>MIXES</span><b>Program · Vertical · VOD</b><small>Control what each destination hears</small></div>
      </div>
    </section>
  )
}
