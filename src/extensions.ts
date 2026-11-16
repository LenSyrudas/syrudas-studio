import type { StudioLayer } from './types/studio'

export interface SyrudasExtension {
  format: 'syrudas-extension'
  apiVersion: 1
  id: string
  name: string
  version: string
  publisher: string
  description: string
  widgets: Array<{ name: string; type: 'text' | 'shape' | 'timer' | 'browser'; x?: number; y?: number; width?: number; height?: number; text?: string; color?: string; url?: string; fontSize?: number }>
}

export function parseExtension(raw: unknown): SyrudasExtension {
  if (!raw || typeof raw !== 'object') throw new Error('The extension manifest is invalid')
  const value = raw as Record<string, unknown>
  if (value.format !== 'syrudas-extension' || value.apiVersion !== 1) throw new Error('This extension targets an unsupported Syrudas API')
  if (!/^[a-z][a-z0-9-]{2,60}$/.test(String(value.id))) throw new Error('Extension IDs must be lowercase slugs')
  if (!Array.isArray(value.widgets) || value.widgets.length < 1 || value.widgets.length > 20) throw new Error('Extensions must declare between 1 and 20 widgets')
  const widgets = value.widgets.map((rawWidget, index) => {
    const widget = (rawWidget ?? {}) as Record<string, unknown>
    if (!['text', 'shape', 'timer', 'browser'].includes(String(widget.type))) throw new Error(`Widget ${index + 1} uses an unsupported API`)
    const url = String(widget.url ?? '')
    if (widget.type === 'browser' && !/^https?:\/\//i.test(url)) throw new Error('Browser widgets require an HTTP or HTTPS URL')
    const color = String(widget.color ?? '#d9ff63')
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Widget colors must be six-digit hex values')
    return { name: String(widget.name ?? `Widget ${index + 1}`).slice(0, 80), type: widget.type as SyrudasExtension['widgets'][number]['type'], x: Number(widget.x) || 80, y: Number(widget.y) || 80, width: Math.max(40, Math.min(3840, Number(widget.width) || 640)), height: Math.max(8, Math.min(2160, Number(widget.height) || 180)), text: String(widget.text ?? '').slice(0, 4000), color, url: url.slice(0, 2048), fontSize: Math.max(12, Math.min(300, Number(widget.fontSize) || 72)) }
  })
  return { format: 'syrudas-extension', apiVersion: 1, id: String(value.id), name: String(value.name ?? value.id).slice(0, 100), version: String(value.version ?? '1.0.0').slice(0, 30), publisher: String(value.publisher ?? 'Unknown publisher').slice(0, 100), description: String(value.description ?? '').slice(0, 500), widgets }
}

export function extensionLayers(extension: SyrudasExtension): StudioLayer[] {
  return extension.widgets.map((widget, index) => ({ id: `extension-${extension.id}-${index}`, name: widget.name, type: widget.type, x: Math.max(-5000, Math.min(5000, widget.x ?? 80)), y: Math.max(-5000, Math.min(5000, widget.y ?? 80)), width: widget.width ?? 640, height: widget.height ?? 180, rotation: 0, opacity: 1, visible: true, locked: false, text: widget.type === 'timer' ? widget.text || '05:00' : widget.text, fontSize: widget.fontSize, textColor: '#f4f5f2', backgroundColor: widget.color, src: widget.type === 'browser' ? widget.url : undefined, align: 'left' }))
}
