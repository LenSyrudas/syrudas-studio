import { useEffect, useRef, type MutableRefObject, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'
import type { EncoderSettings, MediaSource, RenderStats, Scene, StudioLayer } from '../types/studio'
import type { ChatMessage } from '../types/platform'
import type { BrowserFrame } from '../hooks/useBrowserSources'
import type { GameFrame } from '../hooks/useGameCapture'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from './ui/context-menu'

interface StudioCanvasProps {
  canvasRef: RefObject<HTMLCanvasElement | null>
  scene: Scene
  sources: MediaSource[]
  encoder: EncoderSettings
  selectedLayerId: string | null
  showSafe: boolean
  onSelect: (id: string | null) => void
  onUpdate: (id: string, patch: Partial<StudioLayer>, transient?: boolean) => void
  onBeginChange: () => void
  onEndChange: () => void
  /** Right-click layer actions from the canvas menu. */
  onLayerAction?: (action: 'delete' | 'duplicate' | 'move-up' | 'move-down' | 'toggle-lock' | 'toggle-visible', id: string) => void
  /** Add a layer from the empty-canvas right-click menu. */
  onAddLayer?: (type: 'text' | 'chat' | 'shape' | 'camera' | 'capture') => void
  statsRef?: MutableRefObject<RenderStats>
  chatMessages?: ChatMessage[]
  alerts?: ChatMessage[]
  browserFrames?: MutableRefObject<Map<string, BrowserFrame>>
  gameFrames?: MutableRefObject<Map<string, GameFrame>>
  /** Per-layer status text for game capture layers (empty string = live). */

  /** Logical coordinate space of the canvas. Defaults to landscape 1920×1080. */
  logicalWidth?: number
  logicalHeight?: number
  /** Pixel size of the encoded output. Defaults to the shared encoder resolution. */
  outputResolution?: string
}

type DragEdge = 'se' | 'n' | 's' | 'e' | 'w'
type DragState = {
  id: string; startX: number; startY: number; x: number; y: number; width: number; height: number
  mode: 'move' | 'resize' | 'crop'; edge: DragEdge
  crop: { top: number; right: number; bottom: number; left: number }
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, Math.min(radius, width / 2, height / 2))
}

function drawCover(ctx: CanvasRenderingContext2D, source: CanvasImageSource, sourceWidth: number, sourceHeight: number, x: number, y: number, width: number, height: number, layer?: StudioLayer) {
  const left = sourceWidth * (layer?.cropLeft ?? 0) / 100
  const right = sourceWidth * (layer?.cropRight ?? 0) / 100
  const top = sourceHeight * (layer?.cropTop ?? 0) / 100
  const bottom = sourceHeight * (layer?.cropBottom ?? 0) / 100
  const availableWidth = Math.max(1, sourceWidth - left - right)
  const availableHeight = Math.max(1, sourceHeight - top - bottom)
  const fit = layer?.fit ?? 'cover'
  if (fit === 'fill') {
    ctx.drawImage(source, left, top, availableWidth, availableHeight, x, y, width, height)
    return
  }
  const scale = fit === 'contain' ? Math.min(width / availableWidth, height / availableHeight) : Math.max(width / availableWidth, height / availableHeight)
  const cropWidth = width / scale
  const cropHeight = height / scale
  const offsetX = fit === 'contain' ? (width - availableWidth * scale) / 2 : 0
  const offsetY = fit === 'contain' ? (height - availableHeight * scale) / 2 : 0
  const sourceX = fit === 'contain' ? left : left + (availableWidth - cropWidth) / 2
  const sourceY = fit === 'contain' ? top : top + (availableHeight - cropHeight) / 2
  ctx.drawImage(source, sourceX, sourceY, Math.min(availableWidth, cropWidth), Math.min(availableHeight, cropHeight), x + offsetX, y + offsetY, fit === 'contain' ? availableWidth * scale : width, fit === 'contain' ? availableHeight * scale : height)
}

function parseHex(color: string) {
  const normalized = color.replace('#', '')
  return [0, 2, 4].map((offset) => Number.parseInt(normalized.slice(offset, offset + 2), 16) || 0)
}

export function StudioCanvas({ canvasRef, scene, sources, encoder, selectedLayerId, showSafe, onSelect, onUpdate, onBeginChange, onEndChange, onLayerAction, onAddLayer, statsRef, chatMessages = [], alerts = [], browserFrames, gameFrames, logicalWidth = 1920, logicalHeight = 1080, outputResolution }: StudioCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const imagesRef = useRef(new Map<string, HTMLImageElement>())
  const videosRef = useRef(new Map<string, HTMLVideoElement>())
  const keyedCanvasRef = useRef(new Map<string, HTMLCanvasElement>())
  const timerStartsRef = useRef(new Map<string, { startedAt: number; initial: string }>())
  const dragRef = useRef<DragState | null>(null)
  const selectedLayer = scene.layers.find((layer) => layer.id === selectedLayerId && layer.visible)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const [width, height] = (outputResolution ?? encoder.resolution).split('x').map(Number)
    canvas.width = width
    canvas.height = height
  }, [canvasRef, encoder.resolution, outputResolution])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let animation = 0
    let statsStarted = performance.now()
    let statsFrames = 0
    let renderedFrames = statsRef?.current.renderedFrames ?? 0

    const getImage = (src: string) => {
      let image = imagesRef.current.get(src)
      if (!image) {
        image = new Image()
        image.src = src
        imagesRef.current.set(src, image)
      }
      return image
    }

    const getVideo = (source: MediaSource) => {
      let video = videosRef.current.get(source.id)
      if (!video && source.stream) {
        video = document.createElement('video')
        video.muted = true
        video.playsInline = true
        video.autoplay = true
        video.srcObject = source.stream
        void video.play()
        videosRef.current.set(source.id, video)
      }
      if (video && video.srcObject !== source.stream) video.srcObject = source.stream ?? null
      return video
    }

    const applyChromaKey = (id: string, source: CanvasImageSource, width: number, height: number, layer: StudioLayer) => {
      let keyed = keyedCanvasRef.current.get(id)
      if (!keyed) {
        keyed = document.createElement('canvas')
        keyedCanvasRef.current.set(id, keyed)
      }
      keyed.width = width
      keyed.height = height
      const keyContext = keyed.getContext('2d', { willReadFrequently: true })
      if (!keyContext) return source
      keyContext.drawImage(source, 0, 0, width, height)
      const pixels = keyContext.getImageData(0, 0, width, height)
      const [red, green, blue] = parseHex(layer.chromaColor ?? '#00ff00')
      const threshold = (layer.chromaSimilarity ?? 35) / 100 * 441.673
      const softness = Math.max(12, threshold * 0.25)
      for (let index = 0; index < pixels.data.length; index += 4) {
        const distance = Math.hypot(pixels.data[index] - red, pixels.data[index + 1] - green, pixels.data[index + 2] - blue)
        if (distance < threshold) pixels.data[index + 3] = 0
        else if (distance < threshold + softness) pixels.data[index + 3] = Math.round(pixels.data[index + 3] * (distance - threshold) / softness)
      }
      keyContext.putImageData(pixels, 0, 0)
      return keyed
    }

    const drawCameraPlaceholder = (layer: StudioLayer, x: number, y: number) => {
      const gradient = ctx.createLinearGradient(x, y, x + layer.width, y + layer.height)
      gradient.addColorStop(0, '#24312e')
      gradient.addColorStop(0.55, '#141d20')
      gradient.addColorStop(1, '#0b1016')
      ctx.fillStyle = gradient
      ctx.fillRect(x, y, layer.width, layer.height)
      ctx.strokeStyle = 'rgba(217,255,99,.13)'
      ctx.lineWidth = 2
      for (let offset = -layer.height; offset < layer.width; offset += 70) {
        ctx.beginPath()
        ctx.moveTo(x + offset, y + layer.height)
        ctx.lineTo(x + offset + layer.height, y)
        ctx.stroke()
      }
      const centerX = x + layer.width / 2
      const centerY = y + layer.height / 2 - 12
      ctx.fillStyle = 'rgba(233,240,230,.15)'
      ctx.beginPath()
      ctx.arc(centerX, centerY - 35, Math.min(42, layer.height * 0.13), 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(centerX, centerY + 76, Math.min(95, layer.width * 0.2), Math.PI, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#eff4ed'
      ctx.font = `600 ${Math.max(16, layer.width * 0.038)}px Manrope`
      ctx.textAlign = 'center'
      ctx.fillText('CAMERA SOURCE', centerX, y + layer.height - 43)
      ctx.fillStyle = '#9aa79f'
      ctx.font = `500 ${Math.max(12, layer.width * 0.025)}px DM Mono`
      ctx.fillText('CONNECT TO GO LIVE', centerX, y + layer.height - 20)
      ctx.textAlign = 'left'
    }

    const drawLayer = (layer: StudioLayer) => {
      if (!layer.visible) return
      ctx.save()
      ctx.globalAlpha = layer.opacity
      ctx.translate(layer.x + layer.width / 2, layer.y + layer.height / 2)
      ctx.rotate(layer.rotation * Math.PI / 180)
      const x = -layer.width / 2
      const y = -layer.height / 2
      ctx.filter = `brightness(${layer.brightness ?? 100}%) contrast(${layer.contrast ?? 100}%) saturate(${layer.saturation ?? 100}%) hue-rotate(${layer.hue ?? 0}deg) blur(${layer.blur ?? 0}px)`

      if (layer.type === 'camera' || layer.type === 'screen' || layer.type === 'media') {
        roundedRect(ctx, x, y, layer.width, layer.height, 18)
        ctx.clip()
        const source = sources.find((item) => item.id === layer.sourceId && item.status === 'connected')
        const video = source ? getVideo(source) : null
        if (video && video.readyState >= 2 && video.videoWidth) {
          const drawable = layer.chromaKey ? applyChromaKey(layer.id, video, video.videoWidth, video.videoHeight, layer) : video
          drawCover(ctx, drawable, video.videoWidth, video.videoHeight, x, y, layer.width, layer.height, layer)
        } else {
          drawCameraPlaceholder(layer, x, y)
        }
        ctx.filter = 'none'
        ctx.strokeStyle = 'rgba(217,255,99,.65)'
        ctx.lineWidth = 3
        roundedRect(ctx, x + 1.5, y + 1.5, layer.width - 3, layer.height - 3, 18)
        ctx.stroke()
      } else if (layer.type === 'image' && layer.src) {
        const image = getImage(layer.src)
        if (image.complete && image.naturalWidth) {
          const drawable = layer.chromaKey ? applyChromaKey(layer.id, image, image.naturalWidth, image.naturalHeight, layer) : image
          drawCover(ctx, drawable, image.naturalWidth, image.naturalHeight, x, y, layer.width, layer.height, layer)
        }
      } else if (layer.type === 'browser') {
        const frame = browserFrames?.current.get(layer.id)
        if (frame) {
          drawCover(ctx, frame.bitmap, frame.width, frame.height, x, y, layer.width, layer.height, layer)
        } else {
          ctx.fillStyle = '#101812'
          ctx.fillRect(x, y, layer.width, layer.height)
          ctx.strokeStyle = '#465437'
          ctx.strokeRect(x, y, layer.width, layer.height)
          ctx.fillStyle = '#d9ff63'
          ctx.font = '600 22px DM Mono'
          ctx.fillText('SANDBOXED BROWSER SOURCE', x + 28, y + 46, layer.width - 56)
          ctx.fillStyle = '#94a08d'
          ctx.font = '400 18px Manrope'
          ctx.fillText(window.syrudasNative ? 'Loading real frames into the program canvas…' : 'Open the Windows app to render browser sources', x + 28, y + 82, layer.width - 56)
        }
      } else if (layer.type === 'game') {
        const frame = gameFrames?.current.get(layer.id)
        if (frame) {
          drawCover(ctx, frame.frame, frame.width, frame.height, x, y, layer.width, layer.height, layer)
        } else {
          ctx.fillStyle = '#0d1216'
          ctx.fillRect(x, y, layer.width, layer.height)
          ctx.strokeStyle = '#3d4a35'
          ctx.strokeRect(x, y, layer.width, layer.height)
          ctx.fillStyle = '#d9ff63'
          ctx.font = '600 22px DM Mono'
          ctx.fillText('GAME CAPTURE', x + 28, y + 46, layer.width - 56)
          ctx.fillStyle = '#94a08d'
          ctx.font = '400 18px Manrope'
          // Never draw live capture status onto the canvas: it is the encoded
          // program output, so raw errors (window titles, engine messages) end
          // up in recordings and on stream. Failures surface as toasts and in
          // the Sources panel instead.
          ctx.fillText(window.syrudasNative ? 'Game capture — waiting for frames from the game' : 'Game capture needs the Syrudas Windows app', x + 28, y + 82, layer.width - 56)
        }
      } else if (layer.type === 'shape') {
        ctx.fillStyle = layer.backgroundColor ?? '#d9ff63'
        roundedRect(ctx, x, y, layer.width, layer.height, Math.min(8, layer.height / 2))
        ctx.fill()
      } else if (layer.type === 'chat') {
        ctx.fillStyle = layer.backgroundColor ?? '#10151c'
        roundedRect(ctx, x, y, layer.width, layer.height, 20)
        ctx.fill()
        ctx.strokeStyle = 'rgba(255,255,255,.12)'
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.fillStyle = '#d9ff63'
        ctx.font = `600 ${Math.max(14, layer.width * 0.039)}px DM Mono`
        ctx.fillText('LIVE CHAT', x + 25, y + 42)
        ctx.fillStyle = '#7f8a84'
        ctx.font = `500 ${Math.max(11, layer.width * 0.029)}px DM Mono`
        ctx.textAlign = 'right'
        ctx.fillText(String(chatMessages.length), x + layer.width - 24, y + 42)
        ctx.textAlign = 'left'
        const messages = chatMessages.slice(-4)
        const rowHeight = (layer.height - 80) / 4
        if (!messages.length) {
          ctx.fillStyle = '#859188'
          ctx.font = `400 ${Math.max(12, layer.width * 0.03)}px Manrope`
          ctx.fillText('Connect Twitch or YouTube to receive live chat', x + 28, y + 105, layer.width - 56)
        }
        messages.forEach((item, index) => {
          const rowY = y + 74 + index * rowHeight
          ctx.fillStyle = index % 2 ? 'rgba(255,255,255,.025)' : 'rgba(255,255,255,.045)'
          roundedRect(ctx, x + 16, rowY, layer.width - 32, rowHeight - 10, 10)
          ctx.fill()
          const tag = item.platform === 'youtube' ? 'YT ' : 'TW '
          ctx.font = `600 ${Math.max(12, layer.width * 0.034)}px Manrope`
          const tagWidth = ctx.measureText(tag).width
          ctx.fillStyle = item.platform === 'youtube' ? '#ff8d8d' : '#b69aff'
          ctx.fillText(tag, x + 29, rowY + 26)
          ctx.fillStyle = item.color
          ctx.fillText(item.author, x + 29 + tagWidth, rowY + 26, layer.width - 58 - tagWidth)
          ctx.fillStyle = '#c9d0cb'
          ctx.font = `400 ${Math.max(12, layer.width * 0.034)}px Manrope`
          ctx.fillText(item.text, x + 29, rowY + 51, layer.width - 58)
        })
      } else if (layer.type === 'alert') {
        const alert = alerts.find((item) => Date.now() - item.timestamp < 8000)
        if (alert) {
          const accent = ({ follow: '#8be876', subscription: '#b69aff', cheer: '#ffd63f', raid: '#ff9a5c' } as Partial<Record<ChatMessage['kind'], string>>)[alert.kind] ?? '#d9ff63'
          ctx.fillStyle = layer.backgroundColor ?? '#182116'
          roundedRect(ctx, x, y, layer.width, layer.height, 20)
          ctx.fill()
          ctx.strokeStyle = accent
          ctx.lineWidth = 3
          ctx.stroke()
          ctx.fillStyle = accent
          ctx.font = `700 ${Math.max(16, layer.width * 0.045)}px DM Mono`
          ctx.fillText(alert.kind.toUpperCase(), x + 24, y + 40)
          ctx.fillStyle = '#f0f4ec'
          ctx.font = `700 ${Math.max(18, layer.width * 0.055)}px Manrope`
          ctx.fillText(alert.author, x + 24, y + 85, layer.width - 48)
          ctx.fillStyle = '#c8d3c2'
          ctx.font = `400 ${Math.max(13, layer.width * 0.033)}px Manrope`
          ctx.fillText(alert.text, x + 24, y + 120, layer.width - 48)
        }
      } else if (layer.type === 'timer') {
        ctx.textAlign = layer.align ?? 'center'
        ctx.fillStyle = layer.textColor ?? '#f4f5f2'
        ctx.font = `500 ${layer.fontSize ?? 160}px DM Mono`
        const textX = layer.align === 'left' ? x : layer.align === 'right' ? x + layer.width : 0
        const initial = layer.text || '05:00'
        let timer = timerStartsRef.current.get(layer.id)
        if (!timer || timer.initial !== initial) {
          timer = { startedAt: Date.now(), initial }
          timerStartsRef.current.set(layer.id, timer)
        }
        const parts = initial.split(':').map(Number)
        const initialSeconds = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : (parts[0] || 5) * 60 + (parts[1] || 0)
        const remaining = Math.max(0, initialSeconds - Math.floor((Date.now() - timer.startedAt) / 1000))
        const hours = Math.floor(remaining / 3600)
        const minutes = Math.floor(remaining / 60) % 60
        const seconds = remaining % 60
        const display = hours > 0 ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
        ctx.fillText(display, textX, y + (layer.fontSize ?? 160), layer.width)
        ctx.textAlign = 'left'
      } else if (layer.type === 'text') {
        const align = layer.align ?? 'left'
        ctx.textAlign = align
        const textX = align === 'left' ? x : align === 'right' ? x + layer.width : 0
        const fontSize = layer.fontSize ?? 72
        const lines = (layer.text ?? '').split('\n')
        ctx.fillStyle = layer.textColor ?? '#f4f5f2'
        ctx.font = `800 ${fontSize}px Manrope`
        lines.forEach((line, index) => ctx.fillText(line, textX, y + fontSize + index * fontSize * 1.02, layer.width))
        if (layer.subtext) {
          ctx.fillStyle = '#c6cec7'
          ctx.font = `500 ${Math.max(14, fontSize * 0.25)}px DM Mono`
          ctx.fillText(layer.subtext, textX, y + fontSize + lines.length * fontSize * 1.02 + 24, layer.width)
        }
        ctx.textAlign = 'left'
      }
      ctx.restore()
    }

    const render = () => {
      const scaleX = canvas.width / logicalWidth
      const scaleY = canvas.height / logicalHeight
      ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0)
      ctx.clearRect(0, 0, logicalWidth, logicalHeight)
      ctx.fillStyle = scene.background
      ctx.fillRect(0, 0, logicalWidth, logicalHeight)

      if (scene.backgroundImage) {
        const image = getImage(scene.backgroundImage)
        if (image.complete && image.naturalWidth) drawCover(ctx, image, image.naturalWidth, image.naturalHeight, 0, 0, logicalWidth, logicalHeight)
        const shade = ctx.createLinearGradient(0, 0, logicalWidth, logicalHeight)
        shade.addColorStop(0, 'rgba(5,9,12,.2)')
        shade.addColorStop(0.5, 'rgba(5,9,12,.5)')
        shade.addColorStop(1, 'rgba(5,9,12,.85)')
        ctx.fillStyle = shade
        ctx.fillRect(0, 0, logicalWidth, logicalHeight)
        const lowerShade = ctx.createLinearGradient(0, logicalHeight * 0.42, 0, logicalHeight)
        lowerShade.addColorStop(0, 'rgba(5,8,10,0)')
        lowerShade.addColorStop(1, 'rgba(5,8,10,.92)')
        ctx.fillStyle = lowerShade
        ctx.fillRect(0, logicalHeight * 0.37, logicalWidth, logicalHeight * 0.63)
      } else {
        const glow = ctx.createRadialGradient(logicalWidth / 2, logicalHeight * 0.39, 20, logicalWidth / 2, logicalHeight * 0.39, logicalHeight * 0.79)
        glow.addColorStop(0, 'rgba(128,159,103,.18)')
        glow.addColorStop(1, 'rgba(5,8,10,0)')
        ctx.fillStyle = glow
        ctx.fillRect(0, 0, logicalWidth, logicalHeight)
        ctx.strokeStyle = 'rgba(217,255,99,.045)'
        ctx.lineWidth = 1
        for (let x = 0; x <= logicalWidth; x += 96) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, logicalHeight); ctx.stroke() }
        for (let y = 0; y <= logicalHeight; y += 96) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(logicalWidth, y); ctx.stroke() }
      }
      scene.layers.forEach(drawLayer)
      renderedFrames += 1
      statsFrames += 1
      const now = performance.now()
      if (statsRef && now - statsStarted >= 1000) {
        statsRef.current = { fps: Math.round(statsFrames * 1000 / (now - statsStarted)), renderedFrames, lastFrameAt: Date.now() }
        statsFrames = 0
        statsStarted = now
      }
      animation = requestAnimationFrame(render)
    }
    render()
    return () => cancelAnimationFrame(animation)
  }, [canvasRef, encoder.resolution, outputResolution, logicalWidth, logicalHeight, scene, sources, statsRef, chatMessages, alerts, browserFrames, gameFrames])

  const logicalPoint = (event: ReactPointerEvent) => {
    const rect = wrapRef.current!.getBoundingClientRect()
    return { x: (event.clientX - rect.left) * logicalWidth / rect.width, y: (event.clientY - rect.top) * logicalHeight / rect.height }
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const point = logicalPoint(event)
    const resizeTarget = (event.target as HTMLElement).dataset.resize as DragEdge | undefined
    const hit = resizeTarget
      ? selectedLayer
      : [...scene.layers].reverse().find((layer) => layer.visible && point.x >= layer.x && point.x <= layer.x + layer.width && point.y >= layer.y && point.y <= layer.y + layer.height)
    if (!hit) { onSelect(null); return }
    onSelect(hit.id)
    if (hit.locked) return
    event.currentTarget.setPointerCapture(event.pointerId)
    // Alt (Option) turns an edge drag into a crop, OBS-style: the edge moves,
    // the layer's box does not resize or shift. Only media layers can crop.
    const croppable = ['camera', 'screen', 'media', 'image', 'browser', 'game'].includes(hit.type)
    const mode = !resizeTarget ? 'move' : event.altKey && croppable ? 'crop' : 'resize'
    dragRef.current = {
      id: hit.id, startX: point.x, startY: point.y, x: hit.x, y: hit.y, width: hit.width, height: hit.height,
      mode, edge: resizeTarget ?? 'se',
      crop: { top: hit.cropTop ?? 0, right: hit.cropRight ?? 0, bottom: hit.cropBottom ?? 0, left: hit.cropLeft ?? 0 },
    }
    onBeginChange()
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const point = logicalPoint(event)
    const dx = point.x - drag.startX
    const dy = point.y - drag.startY
    if (drag.mode === 'crop') {
      const pctX = (dx / Math.max(1, drag.width)) * 100
      const pctY = (dy / Math.max(1, drag.height)) * 100
      const crop = { ...drag.crop }
      if (drag.edge === 'w') crop.left = drag.crop.left + pctX
      if (drag.edge === 'e') crop.right = drag.crop.right - pctX
      if (drag.edge === 'n') crop.top = drag.crop.top + pctY
      if (drag.edge === 's' || drag.edge === 'se') crop.bottom = drag.crop.bottom - pctY
      if (drag.edge === 'se') crop.right = drag.crop.right - pctX
      // Clamp like the numeric crop fields: each side 0–45 % of the source.
      crop.left = Math.max(0, Math.min(45, crop.left))
      crop.right = Math.max(0, Math.min(45, crop.right))
      crop.top = Math.max(0, Math.min(45, crop.top))
      crop.bottom = Math.max(0, Math.min(45, crop.bottom))
      onUpdate(drag.id, {
        cropLeft: Math.round(crop.left * 10) / 10,
        cropRight: Math.round(crop.right * 10) / 10,
        cropTop: Math.round(crop.top * 10) / 10,
        cropBottom: Math.round(crop.bottom * 10) / 10,
      }, true)
      return
    }
    if (drag.mode === 'resize') {
      const patch: Partial<StudioLayer> = {}
      if (drag.edge === 'se' || drag.edge === 'e') patch.width = Math.max(40, drag.width + dx)
      if (drag.edge === 'se' || drag.edge === 's') patch.height = Math.max(40, drag.height + dy)
      if (drag.edge === 'w') { patch.x = Math.round(drag.x + dx); patch.width = Math.max(40, drag.width - dx) }
      if (drag.edge === 'n') { patch.y = Math.round(drag.y + dy); patch.height = Math.max(40, drag.height - dy) }
      onUpdate(drag.id, patch, true)
      return
    }
    onUpdate(drag.id, { x: Math.round(drag.x + dx), y: Math.round(drag.y + dy) }, true)
  }

  const handlePointerUp = () => {
    if (!dragRef.current) return
    dragRef.current = null
    onEndChange()
  }

  const handleDoubleClick = () => {
    if (!selectedLayer || selectedLayer.type !== 'text') return
    const value = window.prompt('Edit overlay text. Use a new line for a second line.', selectedLayer.text ?? '')
    if (value !== null) onUpdate(selectedLayer.id, { text: value })
  }

  // Right-click selects whatever layer is under the cursor, so the menu acts
  // on it directly — same as right-clicking a layer in the layers list.
  const handleContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    const rect = wrapRef.current!.getBoundingClientRect()
    const point = { x: (event.clientX - rect.left) * logicalWidth / rect.width, y: (event.clientY - rect.top) * logicalHeight / rect.height }
    const hit = [...scene.layers].reverse().find((layer) => layer.visible && point.x >= layer.x && point.x <= layer.x + layer.width && point.y >= layer.y && point.y <= layer.y + layer.height)
    onSelect(hit?.id ?? null)
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={wrapRef}
          className={`studio-canvas-wrap${logicalHeight > logicalWidth ? ' vertical' : ''}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          onContextMenu={handleContextMenu}
        >
          <canvas ref={canvasRef} className="studio-canvas" aria-label="Interactive program output. Select and drag scene layers." />
          {showSafe && <div className="safe-area"><span>ACTION SAFE</span><i /></div>}
          {selectedLayer && (
            <div
              className={`selection-box ${selectedLayer.locked ? 'is-locked' : ''}`}
              style={{
                left: `${selectedLayer.x / (logicalWidth / 100)}%`, top: `${selectedLayer.y / (logicalHeight / 100)}%`,
                width: `${selectedLayer.width / (logicalWidth / 100)}%`, height: `${selectedLayer.height / (logicalHeight / 100)}%`,
                transform: `rotate(${selectedLayer.rotation}deg)`,
              }}
            >
              <span className="selection-label">{selectedLayer.name}</span>
              {!selectedLayer.locked && <span className="resize-handle edge-n" data-resize="n" aria-hidden="true" />}
              {!selectedLayer.locked && <span className="resize-handle edge-s" data-resize="s" aria-hidden="true" />}
              {!selectedLayer.locked && <span className="resize-handle edge-e" data-resize="e" aria-hidden="true" />}
              {!selectedLayer.locked && <span className="resize-handle edge-w" data-resize="w" aria-hidden="true" />}
              {!selectedLayer.locked && <span className="resize-handle" data-resize="se" aria-hidden="true" />}
            </div>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {selectedLayer && onLayerAction ? (
          <>
            <ContextMenuItem onSelect={() => onLayerAction('toggle-visible', selectedLayer.id)}>{selectedLayer.visible ? 'Hide layer' : 'Show layer'}</ContextMenuItem>
            <ContextMenuItem onSelect={() => onLayerAction('toggle-lock', selectedLayer.id)}>{selectedLayer.locked ? 'Unlock layer' : 'Lock layer'}</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => onLayerAction('move-up', selectedLayer.id)}>Move up</ContextMenuItem>
            <ContextMenuItem onSelect={() => onLayerAction('move-down', selectedLayer.id)}>Move down</ContextMenuItem>
            <ContextMenuItem onSelect={() => onLayerAction('duplicate', selectedLayer.id)}>Duplicate</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem variant="destructive" onSelect={() => onLayerAction('delete', selectedLayer.id)}>Delete layer</ContextMenuItem>
          </>
        ) : onAddLayer ? (
          <>
            <ContextMenuItem onSelect={() => onAddLayer('text')}>Add text</ContextMenuItem>
            <ContextMenuItem onSelect={() => onAddLayer('chat')}>Add chat overlay</ContextMenuItem>
            <ContextMenuItem onSelect={() => onAddLayer('shape')}>Add shape</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => onAddLayer('camera')}>Add camera</ContextMenuItem>
            <ContextMenuItem onSelect={() => onAddLayer('capture')}>Add display or window capture</ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}
