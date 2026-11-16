import { useEffect, useState } from 'react'
import { Camera, MonitorUp, Mic, AppWindow, RefreshCw, Plus } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import type { CaptureDevice } from '../types/studio'

type CaptureTab = 'screen' | 'window' | 'camera' | 'audio'

interface CaptureSourceDialogProps {
  open: boolean
  initialTab: CaptureTab
  devices: CaptureDevice[]
  onOpenChange: (open: boolean) => void
  onRefresh: () => Promise<unknown>
  onConnectScreen: (id?: string, name?: string, kind?: 'screen' | 'window') => Promise<void>
  onConnectCamera: (id?: string) => Promise<void>
  onConnectAudio: (id?: string) => Promise<void>
}

const tabs: { id: CaptureTab; label: string; icon: typeof MonitorUp }[] = [
  { id: 'screen', label: 'Displays', icon: MonitorUp },
  { id: 'window', label: 'Windows', icon: AppWindow },
  { id: 'camera', label: 'Cameras', icon: Camera },
  { id: 'audio', label: 'Audio inputs', icon: Mic },
]

export function CaptureSourceDialog({ open, initialTab, devices, onOpenChange, onRefresh, onConnectScreen, onConnectCamera, onConnectAudio }: CaptureSourceDialogProps) {
  const [tab, setTab] = useState<CaptureTab>(initialTab)
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setTab(initialTab)
    setLoading(true)
    void onRefresh().finally(() => setLoading(false))
  }, [open, initialTab, onRefresh])

  const connect = async (device: CaptureDevice) => {
    setBusyId(device.id)
    try {
      if (device.kind === 'camera') await onConnectCamera(device.id)
      else if (device.kind === 'audio') await onConnectAudio(device.id)
      else await onConnectScreen(device.id, device.name, device.kind)
      onOpenChange(false)
    } finally {
      setBusyId(null)
    }
  }

  const visible = devices.filter((device) => device.kind === tab)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="emit-dialog capture-dialog">
        <DialogHeader>
          <DialogTitle><Plus size={20} /> Add a production source</DialogTitle>
          <DialogDescription>Select an exact device or window. Each input gets its own mixer channel.</DialogDescription>
        </DialogHeader>
        <div className="capture-tabs" role="tablist" aria-label="Capture source types">
          {tabs.map(({ id, label, icon: Icon }) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}><Icon size={16} />{label}</button>)}
        </div>
        <div className="capture-dialog-tools"><span>{visible.length} {tab === 'audio' ? 'inputs' : 'sources'} available</span><button onClick={() => { setLoading(true); void onRefresh().finally(() => setLoading(false)) }} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button></div>
        <div className="capture-grid">
          {visible.map((device) => (
            <button className="capture-source" key={`${device.kind}-${device.id}`} disabled={busyId !== null} onClick={() => void connect(device)}>
              {device.thumbnail ? <img src={device.thumbnail} alt="" /> : <div className="capture-device-icon">{tab === 'camera' ? <Camera size={28} /> : tab === 'audio' ? <Mic size={28} /> : <MonitorUp size={28} />}</div>}
              <span>{device.name}</span>
              <small>{busyId === device.id ? 'Connecting…' : device.kind === 'window' ? 'Window capture' : device.kind === 'screen' ? 'Display + system audio' : device.kind === 'camera' ? 'Video device' : 'Independent mixer channel'}</small>
            </button>
          ))}
        </div>
        {!loading && !visible.length && <div className="capture-empty"><MonitorUp size={28} /><h3>No {tab} sources found</h3><p>{tab === 'screen' || tab === 'window' ? 'Use the browser picker, or open Syrudas for Windows to select an exact source.' : 'Connect a device and grant permission, then refresh this list.'}</p>{(tab === 'screen' || tab === 'window') && <button className="primary-action" onClick={() => { void onConnectScreen(undefined, undefined, tab).then(() => onOpenChange(false)) }}>Open display picker</button>}</div>}
      </DialogContent>
    </Dialog>
  )
}
