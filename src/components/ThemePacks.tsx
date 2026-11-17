import { Palette } from 'lucide-react'
import { themePacks, type ThemePack } from '../themes'

/** Theme pack picker: installs a coordinated scene collection in one undoable step. */
export function ThemePacks({ onApply }: { onApply: (pack: ThemePack) => void }) {
  return (
    <section className="property-section theme-packs">
      <div className="panel-label"><span><Palette size={12} /> THEME PACKS</span></div>
      <p className="setting-note">Install a coordinated overlay package — main, starting, and chatting scenes with matched colors. Replaces your current scenes; undo brings them back.</p>
      <div className="theme-grid">
        {themePacks.map((pack) => (
          <button key={pack.id} className="theme-card" onClick={() => onApply(pack)}>
            <span className="theme-swatches">
              <i style={{ background: pack.palette.background }} />
              <i style={{ background: pack.palette.panel }} />
              <i style={{ background: pack.palette.accent }} />
              <i style={{ background: pack.palette.text }} />
            </span>
            <b>{pack.name}</b>
            <small>{pack.description}</small>
          </button>
        ))}
      </div>
    </section>
  )
}
