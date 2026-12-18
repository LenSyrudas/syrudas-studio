import { useEffect, useMemo, useState } from 'react'
import { BadgeCheck, Camera, ChevronLeft, ChevronRight, CircleAlert, ExternalLink, GraduationCap, Mic, Radio, RefreshCw, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import {
  applyWizardDestination, buildReadiness, getPlatformGuide, platformGuides,
  readinessScore, recommendedEncoder, validateStreamKey, type WizardPlatformId,
} from '../quickstart'
import type { useStudio } from '../hooks/useStudio'
import type { EncoderSettings } from '../types/studio'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

const stepNames = ['Welcome', 'Camera', 'Microphone', 'Platform', 'Ready']

interface SetupWizardProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  studio: ReturnType<typeof useStudio>
  streamKeys: Record<string, string>
  setStreamKeys: React.Dispatch<React.SetStateAction<Record<string, string>>>
  applyEncodingProfile: (settings: EncoderSettings) => void
  onStartTour?: () => void
}

/**
 * Guided first-run setup. Five short steps — welcome, camera, microphone,
 * platform + stream key, readiness — replace the encoder/platform guesswork
 * that new streamers struggle with in OBS-style apps. Every step is skippable
 * and reversible; the full control surface stays one click away.
 */
export function SetupWizard({ open, onOpenChange, studio, streamKeys, setStreamKeys, applyEncodingProfile, onStartTour }: SetupWizardProps) {
  const [step, setStep] = useState(0)
  const [cameraId, setCameraId] = useState('')
  const [micId, setMicId] = useState('')
  const [platform, setPlatform] = useState<WizardPlatformId>('youtube')
  const [customName, setCustomName] = useState('')
  const [customUrl, setCustomUrl] = useState('rtmp://')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setStep(0)
    void studio.refreshDevices()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const cameras = studio.devices.filter((device) => device.kind === 'camera')
  const microphones = studio.devices.filter((device) => device.kind === 'audio')
  const cameraSource = studio.sources.find((source) => source.type === 'camera' && source.status === 'connected' && (!cameraId || source.deviceId === cameraId))
  const cameraReady = studio.sources.some((source) => source.type === 'camera' && source.status === 'connected')
  const micSource = studio.sources.find((source) => source.type === 'microphone' && (micId ? source.deviceId === micId : source.status === 'connected'))
  const micReady = studio.sources.some((source) => source.type === 'microphone' && source.status === 'connected')
  const micLevel = micSource ? Math.round(studio.audioLevels[micSource.id] ?? 0) : 0
  const guide = getPlatformGuide(platform)
  const keyCheck = validateStreamKey(platform, key)
  const customUrlOk = platform !== 'custom' || /^rtmps?:\/\/\S+/.test(customUrl.trim())

  // Preview the wizard's choices against real studio state for the checklist.
  const preview = useMemo(() => applyWizardDestination(studio.destinations, platform, { name: customName, serverUrl: customUrl }), [studio.destinations, platform, customName, customUrl])
  const previewEncoder = useMemo(() => recommendedEncoder(preview.destinations), [preview.destinations])
  const readiness = useMemo(() => buildReadiness({
    sources: studio.sources,
    destinations: preview.destinations,
    streamKeys: { ...streamKeys, [preview.targetId]: key.trim() },
    encoder: previewEncoder,
  }), [studio.sources, preview, streamKeys, key, previewEncoder])
  const score = readinessScore(readiness)

  const openGuide = () => {
    if (!guide.keyUrl) return
    if (window.syrudasNative) void window.syrudasNative.openExternal(guide.keyUrl)
    else window.open(guide.keyUrl, '_blank', 'noopener')
  }

  const finish = () => {
    studio.setDestinations(preview.destinations)
    if (key.trim()) setStreamKeys((current) => ({ ...current, [preview.targetId]: key.trim() }))
    applyEncodingProfile(previewEncoder)
    localStorage.setItem('emit-quickstart-done', '1')
    toast.success(`Setup complete — ${getPlatformGuide(platform).name} is ready. Press Multistream when you want to go live.`)
    onOpenChange(false)
  }

  const dismiss = () => {
    localStorage.setItem('emit-quickstart-done', '1')
    toast.info('No problem — Quick setup lives under the ✦ button up top whenever you want it')
    onOpenChange(false)
  }

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="emit-dialog wizard-dialog">
      <DialogHeader>
        <DialogTitle><Sparkles size={19} /> Quick setup</DialogTitle>
        <DialogDescription>Step {step + 1} of {stepNames.length} — {stepNames[step]}</DialogDescription>
      </DialogHeader>
      <div className="wizard-progress" aria-hidden="true">{stepNames.map((name, index) => <span key={name} className={index === step ? 'active' : index < step ? 'done' : ''} />)}</div>

      {step === 0 && <div className="wizard-step">
        <h3>Live in about two minutes</h3>
        <p>This short setup connects your camera and microphone, picks the right video settings for your platform automatically, and checks that you are ready to go live. No encoder jargon — we handle bitrate, keyframes, and compatibility for you.</p>
        <ul className="wizard-promises">
          <li><BadgeCheck size={14} /> Safe default settings, applied for your platform</li>
          <li><BadgeCheck size={14} /> Your stream key stays in memory only — never saved to disk</li>
          <li><BadgeCheck size={14} /> Every step is skippable and reversible later</li>
        </ul>
        {onStartTour && <button className="secondary-action wizard-wide wizard-tour-link" onClick={onStartTour}>
          <GraduationCap size={15} /> New here? Take the 60-second guided tour of the interface instead
        </button>}
      </div>}

      {step === 1 && <div className="wizard-step">
        <h3><Camera size={17} /> Connect your camera</h3>
        <p>Pick a webcam or capture card. Streaming gameplay or your screen instead? Skip this — you can add a display capture from the Sources panel.</p>
        <div className="wizard-field-row">
          <Select value={cameraId} onValueChange={setCameraId}>
            <SelectTrigger><SelectValue placeholder="System default camera" /></SelectTrigger>
            <SelectContent>{cameras.map((device) => <SelectItem key={device.id} value={device.id}>{device.name}</SelectItem>)}</SelectContent>
          </Select>
          <button className="secondary-action" onClick={() => void studio.refreshDevices()} aria-label="Refresh device list"><RefreshCw size={14} /></button>
        </div>
        <button className="primary-action wizard-wide" disabled={busy} onClick={() => { setBusy(true); void studio.connectCamera(cameraId || undefined).finally(() => setBusy(false)) }}>
          {busy ? 'Connecting…' : cameraSource ? '✓ Camera connected' : cameraReady ? 'Switch to this camera' : 'Connect camera'}
        </button>
        {cameraSource && <p className="wizard-ok">Your camera is showing on the canvas. Drag its frame around once the wizard closes.</p>}
      </div>}

      {step === 2 && <div className="wizard-step">
        <h3><Mic size={17} /> Connect your microphone</h3>
        <p>Noise suppression, echo cancellation, and automatic gain are already turned on — the defaults are right for almost everyone.</p>
        <div className="wizard-field-row">
          <Select value={micId} onValueChange={setMicId}>
            <SelectTrigger><SelectValue placeholder="System default microphone" /></SelectTrigger>
            <SelectContent>{microphones.map((device) => <SelectItem key={device.id} value={device.id}>{device.name}</SelectItem>)}</SelectContent>
          </Select>
          <button className="secondary-action" onClick={() => void studio.refreshDevices()} aria-label="Refresh device list"><RefreshCw size={14} /></button>
        </div>
        <button className="primary-action wizard-wide" disabled={busy} onClick={() => { setBusy(true); void studio.connectMicrophone(micId || undefined).finally(() => setBusy(false)) }}>
          {busy ? 'Connecting…' : micSource?.status === 'connected' ? '✓ Microphone connected' : micReady ? 'Switch to this microphone' : 'Connect microphone'}
        </button>
        {micSource?.status === 'connected' && <div className="wizard-meter-wrap"><div className="wizard-meter"><span style={{ width: `${Math.min(100, micLevel)}%` }} /></div><small>Say something — you should see this move.</small></div>}
      </div>}

      {step === 3 && <div className="wizard-step">
        <h3><Radio size={17} /> Where are you streaming?</h3>
        <div className="wizard-platforms">
          {platformGuides.map((item) => <button key={item.id} className={platform === item.id ? 'active' : ''} onClick={() => setPlatform(item.id)}><b>{item.name}</b><span>{item.tagline}</span></button>)}
        </div>
        {platform === 'custom' && <div className="modal-fields">
          <label>Destination name<input value={customName} onChange={(event) => setCustomName(event.target.value)} placeholder="My streaming service" /></label>
          <label>Server URL<input value={customUrl} onChange={(event) => setCustomUrl(event.target.value)} placeholder="rtmp://…" autoComplete="off" /></label>
          {!customUrlOk && <p className="wizard-warn"><CircleAlert size={13} /> The server URL usually starts with rtmp:// or rtmps://</p>}
        </div>}
        <div className="modal-fields">
          <label>Stream key<input type="password" value={key} onChange={(event) => setKey(event.target.value)} placeholder={guide.keyPlaceholder} autoComplete="off" /></label>
          {key.trim() && keyCheck.warning && <p className="wizard-warn"><CircleAlert size={13} /> {keyCheck.warning}</p>}
          <div className="wizard-keyhelp"><p>{guide.keyHelp}</p>{guide.keyUrl && <button className="secondary-action" onClick={openGuide}><ExternalLink size={13} /> Open {guide.name} dashboard</button>}</div>
        </div>
        <p className="wizard-note">The key stays in memory for this session only and is never written to a project file. Video settings for {guide.name} are applied automatically on the next step. No key handy? Skip this step — you can paste it in the Outputs tab whenever you like.</p>
      </div>}

      {step === 4 && <div className="wizard-step">
        <h3><BadgeCheck size={17} /> Readiness check</h3>
        <p>Recommended settings for {guide.name}: <b>{previewEncoder.resolution.replace('x', '×')} · {previewEncoder.fps} fps · {previewEncoder.bitrate} Mbps</b> — applied when you finish.</p>
        <ul className="wizard-checklist">
          {readiness.map((item) => <li key={item.id} className={item.ok ? 'ok' : ''}>
            <span>{item.ok ? <BadgeCheck size={15} /> : <CircleAlert size={15} />} {item.label}</span>
            {!item.ok && item.hint && <small>{item.hint}</small>}
          </li>)}
        </ul>
        <p className="wizard-note">{score.allGood ? 'Everything checks out — you can go live right after this.' : `${score.ready} of ${score.total} ready. You can finish anyway and fix the rest from the studio panels.`}</p>
      </div>}

      <div className="wizard-nav">
        {step === 0
          ? <button className="secondary-action" onClick={dismiss}>I'll explore on my own</button>
          : <button className="secondary-action" onClick={() => setStep((current) => Math.max(0, current - 1))}><ChevronLeft size={14} /> Back</button>}
        <div className="wizard-nav-right">
          {step > 0 && step < 4 && <button className="secondary-action" onClick={() => setStep((current) => current + 1)}>Skip this step</button>}
          {step < 4
            ? <button className="primary-action" onClick={() => setStep((current) => current + 1)}>Continue <ChevronRight size={14} /></button>
            : <button className="primary-action" onClick={finish}>Finish setup</button>}
        </div>
      </div>
    </DialogContent>
  </Dialog>
}
