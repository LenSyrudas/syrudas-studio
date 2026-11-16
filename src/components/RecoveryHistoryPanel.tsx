import { useEffect, useState } from 'react'
import { Check, ChevronDown, Clock3, History, RefreshCw, Trash2, WifiOff } from 'lucide-react'
import { formatRecoveryDuration, getRecoverySummary, type RecoveryEvent, type RecoverySession } from '../recoveryHistory'

function sessionLabel(session: RecoverySession, active: boolean) {
  const time = new Date(session.startedAt).toLocaleString([], {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  return `${active ? 'Current broadcast' : 'Broadcast'} · ${time}`
}

function EventIcon({ event }: { event: RecoveryEvent }) {
  if (event.type === 'recovered') return <Check size={12} />
  if (event.type === 'retry') return <RefreshCw size={12} />
  return <WifiOff size={12} />
}

function eventLabel(event: RecoveryEvent) {
  if (event.type === 'recovered') return `Recovered after ${formatRecoveryDuration(event.downtimeMs ?? 0)}`
  if (event.type === 'retry') return `Retry ${event.attempt} started`
  return event.automatic === false ? 'Disconnected · automatic reconnect off' : 'Disconnected'
}

export function RecoveryHistoryPanel({ sessions, activeSessionId, disabled, onClear }: {
  sessions: RecoverySession[]
  activeSessionId: string | null
  disabled: boolean
  onClear: () => void
}) {
  const [selectedId, setSelectedId] = useState(activeSessionId ?? sessions[0]?.id ?? '')
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!activeSessionId) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [activeSessionId])

  const session = sessions.find((item) => item.id === selectedId) ?? sessions[0]
  const destinations = session?.destinations.filter((destination) => destination.events.length || destination.outage) ?? []
  const summaries = destinations.map((destination) => getRecoverySummary(destination, session?.endedAt, now))
  const totals = summaries.reduce((total, summary) => ({
    disconnects: total.disconnects + summary.disconnects,
    retries: total.retries + summary.retries,
    recoveries: total.recoveries + summary.recoveries,
    downtimeMs: total.downtimeMs + summary.downtimeMs,
  }), { disconnects: 0, retries: 0, recoveries: 0, downtimeMs: 0 })

  return (
    <section className="property-section recovery-history">
      <div className="recovery-history-heading">
        <span><History size={13} /> RECOVERY HISTORY</span>
        {sessions.length > 0 && <button type="button" onClick={onClear} disabled={disabled} aria-label="Clear recovery history"><Trash2 size={12} /> Clear</button>}
      </div>
      {!session ? (
        <div className="recovery-history-empty"><Clock3 size={16} /><p>No recovery events yet. Disconnects, retries, and downtime will appear here during and after each broadcast.</p></div>
      ) : (
        <>
          <div className="recovery-session-picker">
            <select aria-label="Recovery session" value={session.id} onChange={(event) => setSelectedId(event.target.value)}>
              {sessions.map((item) => <option key={item.id} value={item.id}>{sessionLabel(item, item.id === activeSessionId)}</option>)}
            </select>
            <span className={session.id === activeSessionId ? 'active' : ''}>{session.id === activeSessionId ? 'RECORDING' : 'ENDED'}</span>
          </div>
          <div className="recovery-session-totals">
            <div><span>DISCONNECTS</span><b>{totals.disconnects}</b></div>
            <div><span>RETRIES</span><b>{totals.retries}</b></div>
            <div><span>RECOVERED</span><b>{totals.recoveries}</b></div>
            <div><span>TOTAL DOWNTIME</span><b>{formatRecoveryDuration(totals.downtimeMs)}</b></div>
          </div>
          {!destinations.length ? (
            <p className="recovery-no-events">No destination interruptions in this broadcast.</p>
          ) : (
            <div className="recovery-destination-list">{destinations.map((destination) => {
              const summary = getRecoverySummary(destination, session.endedAt, now)
              return (
                <details key={destination.id} className={summary.active ? 'has-outage' : ''}>
                  <summary>
                    <div><b>{destination.name}</b><small>{summary.active ? `Offline for ${formatRecoveryDuration(summary.downtimeMs)}` : summary.unresolvedAtStop ? 'Offline when broadcast ended' : `${summary.disconnects} disconnect${summary.disconnects === 1 ? '' : 's'} · ${formatRecoveryDuration(summary.downtimeMs)} downtime`}</small></div>
                    <ChevronDown size={13} />
                  </summary>
                  <div className="recovery-destination-metrics"><span>{summary.retries} retries</span><span>{summary.recoveries} recovered</span><span>{formatRecoveryDuration(summary.downtimeMs)} downtime</span></div>
                  <ol>{[...destination.events].reverse().slice(0, 20).map((event) => (
                    <li key={event.id} className={event.type}>
                      <span className="recovery-event-icon"><EventIcon event={event} /></span>
                      <div><b>{eventLabel(event)}</b><time>{new Date(event.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>{event.detail && <small title={event.detail}>{event.detail}</small>}</div>
                    </li>
                  ))}</ol>
                  {destination.events.length > 20 && <small className="recovery-event-limit">Showing the latest 20 of {destination.events.length} events.</small>}
                </details>
              )
            })}</div>
          )}
          <p className="recovery-storage-note">Latest {sessions.length} of 6 sessions saved on this device. Stream keys are never included.</p>
        </>
      )}
    </section>
  )
}
