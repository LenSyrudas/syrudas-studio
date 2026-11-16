import { useState } from 'react'
import { Keyboard, RotateCcw } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'

const labels: Record<string, string> = { transition: 'Transition preview to program', record: 'Start / stop recording', stream: 'Open preflight / stop stream', mute: 'Mute primary microphone', 'scene-1': 'Scene 1', 'scene-2': 'Scene 2', 'scene-3': 'Scene 3', 'scene-4': 'Scene 4', 'scene-5': 'Scene 5', 'scene-6': 'Scene 6', 'scene-7': 'Scene 7', 'scene-8': 'Scene 8', 'scene-9': 'Scene 9' }

function accelerator(event: React.KeyboardEvent) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return ''
  const parts = []
  if (event.ctrlKey || event.metaKey) parts.push('CommandOrControl')
  if (event.shiftKey) parts.push('Shift')
  if (event.altKey) parts.push('Alt')
  const key = event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key
  parts.push(key)
  return parts.join('+')
}

export function HotkeyDialog({ open, hotkeys, defaults, onOpenChange, onSave }: { open: boolean; hotkeys: Record<string, string>; defaults: Record<string, string>; onOpenChange: (open: boolean) => void; onSave: (hotkeys: Record<string, string>) => void }) {
  const [draft, setDraft] = useState(hotkeys)
  const [capturing, setCapturing] = useState<string | null>(null)
  return <Dialog open={open} onOpenChange={(next) => { setDraft(hotkeys); setCapturing(null); onOpenChange(next) }}>
    <DialogContent className="emit-dialog hotkey-dialog"><DialogHeader><DialogTitle><Keyboard size={20} /> Global production hotkeys</DialogTitle><DialogDescription>These work while another application or game has focus. Click a shortcut, then press a new key combination.</DialogDescription></DialogHeader>
      <div className="hotkey-list">{Object.keys(labels).map((action) => <div key={action}><span>{labels[action]}</span><button className={capturing === action ? 'capturing' : ''} onClick={() => setCapturing(action)} onKeyDown={(event) => { if (capturing !== action) return; event.preventDefault(); if (event.key === 'Escape') { setCapturing(null); return } const next = accelerator(event); if (next) { setDraft((current) => ({ ...current, [action]: next })); setCapturing(null) } }}>{capturing === action ? 'Press keys… · Esc to cancel' : draft[action] || 'Not assigned'}</button></div>)}</div>
      <DialogFooter><button className="secondary-action" onClick={() => setDraft(defaults)}><RotateCcw size={14} /> Restore defaults</button><button className="primary-action" onClick={() => { onSave(draft); onOpenChange(false) }}>Save global hotkeys</button></DialogFooter>
    </DialogContent>
  </Dialog>
}
