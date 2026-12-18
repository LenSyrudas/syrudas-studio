import { useEffect, useRef, useState } from 'react'
import { Camera, MonitorUp, Mic, AppWindow, AudioLines, RefreshCw, Plus, Gamepad2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import type { CaptureDevice } from '../types/studio'
import type { AppAudioSession } from '../types/native'

type CaptureTab = 'screen' | 'window' | 'camera' | 'audio' | 'game' | 'appaudio'

interface CaptureSourceDialogProps {
  open: boolean
  initialTab: CaptureTab
  devices: CaptureDevice[]
  onOpenChange: (open: boolean) => void
  onRefresh: () => Promise<unknown>
  onConnectScreen: (id?: string, name?: string, kind?: 'screen' | 'window') => Promise<boolean | void>
  onConnectCamera: (id?: string) => Promise<boolean | void>
  onConnectAudio: (id?: string) => Promise<boolean | void>
  onConnectGame: (title?: string, anyFullscreen?: boolean, exe?: string) => Promise<boolean | void>
  onConnectAppAudio?: (session: { pid: number; name: string; exe: string }) => void
}

const tabs: { id: CaptureTab; label: string; icon: typeof MonitorUp }[] = [
  { id: 'screen', label: 'Displays', icon: MonitorUp },
  { id: 'window', label: 'Windows', icon: AppWindow },
  { id: 'game', label: 'Games', icon: Gamepad2 },
  { id: 'camera', label: 'Cameras', icon: Camera },
  { id: 'audio', label: 'Audio inputs', icon: Mic },
  { id: 'appaudio', label: 'App audio', icon: AudioLines },
]

const emptyHeadings: Record<Exclude<CaptureTab, 'appaudio'>, string> = {
  screen: 'No displays found', window: 'No windows found', game: 'No games found', camera: 'No cameras found', audio: 'No audio inputs found',
}

export function CaptureSourceDialog({ open, initialTab, devices, onOpenChange, onRefresh, onConnectScreen, onConnectCamera, onConnectAudio, onConnectGame, onConnectAppAudio }: CaptureSourceDialogProps) {
  const [tab, setTab] = useState<CaptureTab>(initialTab)
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [appSessions, setAppSessions] = useState<AppAudioSession[]>([])
  const appAudioSupported = typeof window !== 'undefined' && !!window.syrudasNative?.listAppAudioSessions

  const refreshAppSessions = async () => {
    if (!appAudioSupported) return
    setLoading(true)
    try {
      const result = await window.syrudasNative!.listAppAudioSessions!()
      if (result.ok && result.sessions) {
        setAppSessions([...result.sessions].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })))
      }
    } finally {
      setLoading(false)
    }
  }

  // Read the latest props through refs so the open-effect below only fires when
  // the dialog actually opens. Depending on onRefresh/initialTab directly makes
  // every parent re-render (inline arrow in App) reset the tab and re-fetch in a
  // loop, which made the tab bar impossible to switch.
  const onRefreshRef = useRef(onRefresh)
  onRefreshRef.current = onRefresh
  const initialTabRef = useRef(initialTab)
  initialTabRef.current = initialTab

  useEffect(() => {
    if (!open) return
    setTab(initialTabRef.current)
    if (initialTabRef.current === 'appaudio') void refreshAppSessions()
    else {
      setLoading(true)
      void onRefreshRef.current().finally(() => setLoading(false))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    if (open && tab === 'appaudio') void refreshAppSessions()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  const connect = async (device: CaptureDevice) => {
    setBusyId(device.id)
    try {
      let ok: boolean | void | undefined
      if (tab === 'game') ok = await onConnectGame(device.name, false, device.exe)
      else if (device.kind === 'camera') ok = await onConnectCamera(device.id)
      else if (device.kind === 'audio') ok = await onConnectAudio(device.id)
      else ok = await onConnectScreen(device.id, device.name, device.kind)
      // The dialog only closes on success — closing over a failed connect
      // hid the error behind an "Available" list.
      if (ok === false) return
      onOpenChange(false)
    } finally {
      setBusyId(null)
    }
  }

  const visible = tab === 'appaudio'
    ? []
    : devices
      .filter((device) => device.kind === (tab === 'game' ? 'window' : tab))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))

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
        <div className="capture-dialog-tools"><span>{tab === 'appaudio' ? `${appSessions.length} apps with audio sessions` : `${visible.length} ${tab === 'audio' ? 'inputs' : 'sources'} available`}</span><button onClick={() => { if (tab === 'appaudio') void refreshAppSessions(); else { setLoading(true); void onRefresh().finally(() => setLoading(false)) } }} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button></div>
        {tab === 'appaudio' && (
          <div className="capture-game-tip" role="note">
            <AudioLines size={16} />
            <div>
              <b>Per-application audio</b>
              <span>Capture one app's sound — game, Discord, music player — as its own mixer channel, separate from everything else. Windows 10 2004 or later.</span>
            </div>
          </div>
        )}
        {tab === 'window' && (
          <div className="capture-game-tip" role="note">
            <Gamepad2 size={16} />
            <div>
              <b>Capturing a game?</b>
              <span>Run it in <b>borderless windowed</b> mode — exclusive-fullscreen games can't be captured as a window. Borderless adds no meaningful latency on modern GPUs.</span>
            </div>
          </div>
        )}
        {tab === 'game' && (
          <div className="capture-game-tip" role="note">
            <Gamepad2 size={16} />
            <div>
              <b>Hook-based game capture</b>
              <span>Captures straight from the game's graphics pipeline — works in <b>exclusive fullscreen</b>, keeps the game's frame rate, and ignores anything drawn on top of the window.</span>
            </div>
          </div>
        )}
        <div className="capture-grid">
          {tab === 'appaudio' && appSessions.map((session) => (
            <button className="capture-source" key={`appaudio-${session.pid}`} disabled={busyId !== null} onClick={() => { setBusyId(String(session.pid)); onConnectAppAudio?.(session); setBusyId(null); onOpenChange(false) }}>
              <div className="capture-device-icon"><AudioLines size={28} /></div>
              <span>{session.name}</span>
              <small>{busyId === String(session.pid) ? 'Connecting…' : `${session.exe || 'app'} · ${session.active ? 'playing audio now' : 'audio session idle'}`}</small>
            </button>
          ))}
          {tab === 'game' && (
            <button className="capture-source" disabled={busyId !== null} onClick={() => { setBusyId('__any'); void onConnectGame(undefined, true).then(() => onOpenChange(false)).finally(() => setBusyId(null)) }}>
              <div className="capture-device-icon"><Gamepad2 size={28} /></div>
              <span>Any fullscreen game</span>
              <small>{busyId === '__any' ? 'Connecting…' : 'Follows whichever game is covering a display — in front or not'}</small>
            </button>
          )}
          {visible.map((device) => (
            <button className="capture-source" key={`${device.kind}-${device.id}`} disabled={busyId !== null} onClick={() => void connect(device)}>
              {device.thumbnail
                ? <span className="capture-thumb"><img src={device.thumbnail} alt="" />{device.appIcon && <img className="capture-app-icon" src={device.appIcon} alt="" />}</span>
                : <div className="capture-device-icon">{tab === 'camera' ? <Camera size={28} /> : tab === 'audio' ? <Mic size={28} /> : <MonitorUp size={28} />}</div>}
              <span>{device.name}</span>
              <small>{busyId === device.id ? 'Connecting…' : tab === 'game' ? 'Game capture · works in fullscreen' : device.kind === 'window' ? 'Window capture · borderless for games' : device.kind === 'screen' ? 'Display capture · system audio when available' : device.kind === 'camera' ? 'Video device' : 'Independent mixer channel'}</small>
            </button>
          ))}
        </div>
        {!loading && tab === 'appaudio' && !appSessions.length && <div className="capture-empty"><AudioLines size={28} /><h3>{appAudioSupported ? 'No apps with audio sessions' : 'Needs the Syrudas Windows app'}</h3><p>{appAudioSupported ? 'Start audio in the app you want to capture — a browser tab, Discord, Spotify — then refresh. An app appears here once Windows has seen it make (or prepare) sound.' : 'Per-app audio capture runs in the packaged Syrudas app on Windows 10 2004 or later.'}</p></div>}
        {!loading && tab !== 'appaudio' && !visible.length && <div className="capture-empty"><MonitorUp size={28} /><h3>{emptyHeadings[tab]}</h3><p>{tab === 'screen' || tab === 'window' ? 'Use the browser picker, or open Syrudas for Windows to select an exact source.' : 'Connect a device and grant permission, then refresh this list.'}</p>{(tab === 'screen' || tab === 'window') && <button className="primary-action" onClick={() => { void onConnectScreen(undefined, undefined, tab).then((ok) => { if (ok !== false) onOpenChange(false) }) }}>Open display picker</button>}</div>}
      </DialogContent>
    </Dialog>
  )
}
