import { Check, Gauge, SlidersHorizontal, TriangleAlert } from 'lucide-react'
import type { Destination, EncoderSettings } from '../types/studio'
import { getCompatibilityIssues, getSharedEncodingProfile, platformProfiles } from '../platformProfiles'

interface PlatformProfilePanelProps {
  destinations: Destination[]
  encoder: EncoderSettings
  disabled: boolean
  onApply: (settings: EncoderSettings) => void
}

export function PlatformProfilePanel({ destinations, encoder, disabled, onApply }: PlatformProfilePanelProps) {
  const shared = getSharedEncodingProfile(destinations)
  const issues = getCompatibilityIssues(encoder, destinations)
  return (
    <section className="property-section platform-profiles">
      <div className="panel-label"><span>PLATFORM PROFILES</span><Gauge size={13} /></div>
      <div className="platform-profile-list">
        {Object.values(platformProfiles).map((profile) => {
          const active = destinations.some((destination) => destination.id === profile.id)
          return (
            <div className={active ? 'active' : ''} key={profile.id}>
              <span>{active ? <Check size={12} /> : profile.name.slice(0, 1)}</span>
              <div><b>{profile.name}</b><small>{profile.summary}</small><small>{profile.detail}</small></div>
            </div>
          )
        })}
      </div>
      <div className="shared-profile-target">
        <span>SHARED MASTER TARGET</span>
        <b>{shared.name}</b>
        <small>{shared.settings.resolution.replace('x', '×')} · {shared.settings.fps} FPS · {shared.settings.bitrate} Mbps · {shared.settings.rateControl} · {shared.settings.keyframeInterval}s keyframes</small>
      </div>
      {issues.length > 0 && <div className="profile-warning"><TriangleAlert size={14} /><div>{issues.map((issue) => <span key={issue}>{issue}</span>)}</div></div>}
      <button className="profile-apply" disabled={disabled} onClick={() => onApply(shared.settings)}><SlidersHorizontal size={14} /> Apply shared compatibility profile</button>
      <p>One encode is shared by every destination. The strictest enabled platform limits win.</p>
    </section>
  )
}
