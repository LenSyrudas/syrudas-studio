import { useRef, useState } from 'react'
import { Blocks, Check, Copy, Download, Eye, EyeOff, ExternalLink, FileJson, FolderOpen, Globe2, Link2, Lock, Radio, ShieldCheck, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type { useProjectManager } from '../hooks/useProjectManager'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Switch } from './ui/switch'

export function ProjectDialog({ open, onOpenChange, controller, nativeAvailable, productionActive, sceneCount, layerCount, activeLayerIds }: { open: boolean; onOpenChange: (open: boolean) => void; controller: ReturnType<typeof useProjectManager>; nativeAvailable: boolean; productionActive: boolean; sceneCount: number; layerCount: number; activeLayerIds: string[] }) {
  const [tab, setTab] = useState<'project' | 'extensions' | 'remote'>('project')
  const [showToken, setShowToken] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const copy = async (value: string, label: string) => {
    try {
      if (window.syrudasNative) {
        const result = await window.syrudasNative.copyText(value)
        if (!result.ok) throw new Error(result.error)
      } else {
        try { await navigator.clipboard.writeText(value) }
        catch {
          const field = document.createElement('textarea')
          field.value = value
          field.style.position = 'fixed'
          field.style.opacity = '0'
          document.body.appendChild(field)
          field.select()
          const copied = document.execCommand('copy')
          field.remove()
          if (!copied) throw new Error('Clipboard access was denied')
        }
      }
      toast.success(`${label} copied`)
    } catch { toast.error('Select and copy the value manually') }
  }
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="emit-dialog project-dialog">
      <DialogHeader><DialogTitle><FolderOpen size={20} /> Production workspace</DialogTitle><DialogDescription>Portable projects, safe extensions, and authenticated local control. Credentials are never exported.</DialogDescription></DialogHeader>
      <div className="project-dialog-tabs"><button className={tab === 'project' ? 'active' : ''} onClick={() => setTab('project')}><FileJson size={14} /> Project</button><button className={tab === 'extensions' ? 'active' : ''} onClick={() => setTab('extensions')}><Blocks size={14} /> Extensions</button><button className={tab === 'remote' ? 'active' : ''} onClick={() => setTab('remote')}><Radio size={14} /> Remote</button></div>
      {tab === 'project' && <div className="project-tab-content">
        <div className="project-summary"><div><span>SCENES</span><b>{sceneCount}</b></div><div><span>CANVAS LAYERS</span><b>{layerCount}</b></div><div><span>FORMAT</span><b>v1</b></div></div>
        <div className="project-transfer-actions"><button className="primary-action" disabled={controller.busy} onClick={() => void controller.exportProject()}><Download size={15} /> Export portable backup</button><button className="secondary-action" disabled={controller.busy || productionActive} title={productionActive ? 'Stop recording and streaming before replacing the production' : undefined} onClick={() => nativeAvailable ? void controller.importProject() : fileRef.current?.click()}><Upload size={15} /> Import project / OBS / extension</button></div>
        <input ref={fileRef} className="hidden-input" type="file" accept=".json,application/json" disabled={productionActive} onChange={(event) => { const file = event.target.files?.[0]; if (file) void controller.importProject(file); event.target.value = '' }} />
        <div className="dialog-note"><ShieldCheck size={16} /><p>{productionActive ? 'Stop recording and streaming before importing a project or extension. Exporting a backup remains available.' : 'Syrudas projects embed supported images and media. OBS collections are converted into editable canvas layers. Capture devices, stream keys, tokens, and OBS binary plugins are never transferred automatically.'}</p></div>
        <div className="migration-report"><h3>Import & migration report</h3>{controller.lastImported && <small>{controller.lastImported}</small>}{controller.report.length ? <ul>{controller.report.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p>Import an Syrudas project or OBS scene-collection JSON to see exact mappings and anything that needs manual attention.</p>}</div>
      </div>}
      {tab === 'extensions' && <div className="project-tab-content">
        <div className="extension-intro"><Blocks size={22} /><div><h3>Declarative extension API · v1</h3><p>JSON manifests add text, shapes, timers, and sandboxed browser widgets. They cannot execute JavaScript, access Node, read files, or retrieve stream keys.</p></div></div>
        <button className="secondary-action full-action" disabled={controller.busy || productionActive} onClick={() => nativeAvailable ? void controller.importProject() : fileRef.current?.click()}><Upload size={14} /> Install an Syrudas extension manifest</button>
        <div className="extension-list">{controller.extensions.length ? controller.extensions.map((extension) => <article key={extension.id}><div><b>{extension.name}</b><span>v{extension.version} · {extension.publisher}</span><p>{extension.description || 'Validated canvas widgets for your production.'}</p></div><Switch aria-label={`Enable ${extension.name}`} checked={activeLayerIds.some((id) => id.startsWith(`extension-${extension.id}-`))} onCheckedChange={(enabled) => controller.toggleExtension(extension, enabled)} /></article>) : <div className="extension-empty"><Blocks size={28} /><p>No extensions installed. Choose a signed-by-you or trusted JSON manifest; no marketplace downloads are performed.</p></div>}</div>
        <small className="setting-note">OBS binary plugins and scripts are not compatible. Installing a manifest only registers its declarative widgets; enable them per scene here.</small>
      </div>}
      {tab === 'remote' && <div className="project-tab-content">
        <div className="remote-heading"><Globe2 size={22} /><div><h3>Authenticated localhost remote</h3><p>Scene selection, transitions, record/stream controls, and microphone mute through the built-in web remote and JSON API.</p></div><Switch aria-label="Enable local remote control" checked={controller.remote.enabled} disabled={controller.remote.busy || !nativeAvailable} onCheckedChange={() => void controller.toggleRemote()} /></div>
        {controller.remote.enabled ? <div className="remote-credentials"><label>Local remote URL<div><input readOnly value={controller.remote.url} /><button aria-label="Copy remote URL" onClick={() => void copy(controller.remote.url, 'Remote URL')}><Copy size={14} /></button></div></label><label>Session access token<div><input readOnly type={showToken ? 'text' : 'password'} value={controller.remote.token} /><button aria-label={showToken ? 'Hide remote access token' : 'Show remote access token'} onClick={() => setShowToken((visible) => !visible)}>{showToken ? <EyeOff size={14} /> : <Eye size={14} />}</button><button aria-label="Copy remote access token" onClick={() => void copy(controller.remote.token, 'Access token')}><Copy size={14} /></button></div></label><div className="remote-actions"><button className="primary-action" onClick={() => { const link = `${controller.remote.url}/#token=${controller.remote.token}`; if (window.syrudasNative) void window.syrudasNative.openExternal(link).then((result) => { if (!result.ok) toast.error(result.error ?? 'Could not open the browser') }); else window.open(link, '_blank', 'noopener') }}><ExternalLink size={15} /> Open web remote</button><button className="secondary-action" onClick={() => void copy(`${controller.remote.url}/#token=${controller.remote.token}`, 'Connect link')}><Link2 size={14} /> Copy connect link</button></div><p><Check size={12} /> The connect link opens the web remote already connected — no copy-paste. The token rotates each time the server starts and is not persisted.</p></div> : <div className="dialog-note"><Lock size={16} /><p>{nativeAvailable ? 'Remote control is off. Enable it to bind an ephemeral port on 127.0.0.1 only; no LAN or internet exposure is created.' : 'Open the Windows app to use the authenticated local remote.'}</p></div>}
        <div className="api-details"><b>Control API · v2</b><code>GET /api/v1</code><code>GET /api/v1/events?stats=2</code><code>POST /api/v1/batch</code><span>Authorization: Bearer &lt;session token&gt;</span><p>Self-describing discovery, machine-readable error codes with fix-it hints, rate-limit headers, requestId correlation, and filtered server-sent events. Fetch <code>GET /api/v1</code> for the full endpoint list and copy-paste curl examples. Stream start still requires enabled destinations, compatible settings, and session keys.</p></div>
      </div>}
    </DialogContent>
  </Dialog>
}
