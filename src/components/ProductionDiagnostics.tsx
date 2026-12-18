import { useEffect, useState } from 'react'
import { Activity, Check, Cpu, Database, TriangleAlert } from 'lucide-react'
import type { NativeStatus } from '../types/native'
import { formatBitrate } from '../destinationHealth'
import { labelFor, streamStateLabels } from '../lib/statusLabels'

interface ProductionDiagnosticsProps {
  status: NativeStatus
  renderFps: number
  targetFps: number
  audioChannels: number
  connectedSources: number
}

export function ProductionDiagnostics({ status, renderFps, targetFps, audioChannels, connectedSources }: ProductionDiagnosticsProps) {
  const [storage, setStorage] = useState('')
  const [memory, setMemory] = useState('')
  useEffect(() => {
    const update = () => {
      void navigator.storage?.estimate().then((estimate) => {
        if (estimate.quota) setStorage(`${Math.round((estimate.usage ?? 0) / 1024 / 1024)} MB used · ${Math.round(estimate.quota / 1024 / 1024 / 1024)} GB quota`)
      })
      const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize
      if (heap) setMemory(`${Math.round(heap / 1024 / 1024)} MB renderer heap`)
    }
    const timer = window.setInterval(update, 5000)
    update()
    return () => window.clearInterval(timer)
  }, [])
  const renderHealthy = renderFps >= targetFps * 0.85
  const speedHealthy = !status.speed || status.speed >= 0.95
  return <section className="property-section diagnostics-panel">
    <div className="panel-label"><span><Activity size={12} /> PRODUCTION DIAGNOSTICS</span><span className={renderHealthy && speedHealthy ? 'diagnostic-ok' : 'diagnostic-warn'}>{renderHealthy && speedHealthy ? <Check size={12} /> : <TriangleAlert size={12} />}{renderHealthy && speedHealthy ? 'Healthy' : 'Check load'}</span></div>
    <div className="diagnostic-grid">
      <div><span>COMPOSITOR</span><b>{renderFps} FPS</b><small>Target {targetFps} FPS</small></div>
      <div><span>ENCODER</span><b>{status.fps ?? 0} FPS</b><small>{status.speed ?? 0}× realtime</small></div>
      <div><span>OUTPUT</span><b>{formatBitrate(status.bitrate) || 'Idle'}</b><small>{labelFor(streamStateLabels, status.state)}</small></div>
      <div><span>SOURCES</span><b>{connectedSources}</b><small>{audioChannels} audio channels</small></div>
    </div>
    <div className="diagnostic-detail"><Cpu size={12} /><span>{status.encoderName ?? 'Local compositor'}{memory ? ` · ${memory}` : ''}</span></div>
    {storage && <div className="diagnostic-detail"><Database size={12} /><span>{storage}</span></div>}
  </section>
}
