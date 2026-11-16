import { Crop, Palette, Scan } from 'lucide-react'
import type { StudioLayer } from '../types/studio'
import { Slider } from './ui/slider'
import { Switch } from './ui/switch'

interface LayerEffectsProps {
  layer: StudioLayer
  onUpdate: (patch: Partial<StudioLayer>) => void
}

function EffectSlider({ label, value, min, max, step = 1, suffix = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; suffix?: string; onChange: (value: number) => void }) {
  return <label className="effect-slider"><span>{label}<b>{value}{suffix}</b></span><Slider value={[value]} min={min} max={max} step={step} onValueChange={([next]) => onChange(next)} /></label>
}

export function LayerEffects({ layer, onUpdate }: LayerEffectsProps) {
  return <>
    <section className="property-section">
      <div className="panel-label"><span><Crop size={12} /> FIT & CROP</span></div>
      <div className="segment-control fit-control">{(['cover', 'contain', 'fill'] as const).map((fit) => <button key={fit} className={(layer.fit ?? 'cover') === fit ? 'active' : ''} onClick={() => onUpdate({ fit })}>{fit}</button>)}</div>
      <div className="crop-grid">{(['cropTop', 'cropRight', 'cropBottom', 'cropLeft'] as const).map((key) => <label key={key}><span>{key.replace('crop', '')}</span><input type="number" min={0} max={45} value={layer[key] ?? 0} onChange={(event) => onUpdate({ [key]: Math.max(0, Math.min(45, Number(event.target.value))) })} /></label>)}</div>
    </section>
    <section className="property-section">
      <div className="panel-label"><span><Palette size={12} /> COLOR & EFFECTS</span><button className="text-action" onClick={() => onUpdate({ brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0 })}>Reset</button></div>
      <EffectSlider label="Brightness" value={layer.brightness ?? 100} min={0} max={200} suffix="%" onChange={(brightness) => onUpdate({ brightness })} />
      <EffectSlider label="Contrast" value={layer.contrast ?? 100} min={0} max={200} suffix="%" onChange={(contrast) => onUpdate({ contrast })} />
      <EffectSlider label="Saturation" value={layer.saturation ?? 100} min={0} max={200} suffix="%" onChange={(saturation) => onUpdate({ saturation })} />
      <EffectSlider label="Hue" value={layer.hue ?? 0} min={-180} max={180} suffix="°" onChange={(hue) => onUpdate({ hue })} />
      <EffectSlider label="Blur" value={layer.blur ?? 0} min={0} max={30} step={0.5} suffix=" px" onChange={(blur) => onUpdate({ blur })} />
      <div className="chroma-heading"><div><Scan size={14} /><span>Chroma key</span></div><Switch checked={layer.chromaKey ?? false} onCheckedChange={(chromaKey) => onUpdate({ chromaKey })} /></div>
      {layer.chromaKey && <div className="chroma-controls"><div className="chroma-presets">{([['Green', '#00ff00'], ['Blue', '#0000ff'], ['Magenta', '#ff00ff']] as const).map(([name, hex]) => <button key={hex} className={`chroma-preset ${(layer.chromaColor ?? '#00ff00') === hex ? 'active' : ''}`} style={{ backgroundColor: hex }} title={`${name} screen`} aria-label={`${name} screen`} onClick={() => onUpdate({ chromaColor: hex })} />)}</div><label className="color-field"><input type="color" value={layer.chromaColor ?? '#00ff00'} onChange={(event) => onUpdate({ chromaColor: event.target.value })} /><span>{layer.chromaColor ?? '#00ff00'}</span></label><EffectSlider label="Similarity" value={layer.chromaSimilarity ?? 35} min={1} max={90} suffix="%" onChange={(chromaSimilarity) => onUpdate({ chromaSimilarity })} /><small>Pixel keying is CPU-intensive at high resolutions.</small></div>}
    </section>
  </>
}
