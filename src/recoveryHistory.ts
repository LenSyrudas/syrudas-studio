import type { DestinationHealth } from './types/native'

export const RECOVERY_HISTORY_STORAGE_KEY = 'emit-recovery-history'
export const MAX_RECOVERY_SESSIONS = 6
const MAX_EVENTS_PER_DESTINATION = 200

export type RecoveryEventType = 'disconnected' | 'retry' | 'recovered'

export interface RecoveryEvent {
  id: string
  type: RecoveryEventType
  at: number
  attempt?: number
  downtimeMs?: number
  automatic?: boolean
  detail?: string
}

interface ActiveOutage {
  startedAt: number
  lastAttempt: number
}

export interface DestinationRecovery {
  id: string
  name: string
  events: RecoveryEvent[]
  outage?: ActiveOutage
  nextEventId: number
}

export interface RecoverySession {
  id: string
  startedAt: number
  endedAt?: number
  destinations: DestinationRecovery[]
}

export interface RecoverySummary {
  disconnects: number
  retries: number
  recoveries: number
  downtimeMs: number
  active: boolean
  unresolvedAtStop: boolean
}

export function createRecoverySession(
  destinations: Array<{ id: string; name: string }>,
  startedAt = Date.now(),
  id: string = crypto.randomUUID(),
): RecoverySession {
  return {
    id,
    startedAt,
    destinations: destinations.map((destination) => ({
      id: destination.id,
      name: destination.name,
      events: [],
      nextEventId: 1,
    })),
  }
}

export function recordDestinationHealth(session: RecoverySession, health: DestinationHealth, now = Date.now()): RecoverySession {
  const index = session.destinations.findIndex((destination) => destination.id === health.id)
  const previous = session.destinations[index] ?? {
    id: health.id,
    name: health.name,
    events: [],
    nextEventId: 1,
  }
  let outage = previous.outage
  let nextEventId = previous.nextEventId
  let events = previous.events
  let changed = false

  const addEvent = (event: Omit<RecoveryEvent, 'id'>) => {
    events = [...events, { ...event, id: `${session.id}-${health.id}-${nextEventId}` }].slice(-MAX_EVENTS_PER_DESTINATION)
    nextEventId += 1
    changed = true
  }

  if (health.state === 'reconnecting' || health.state === 'offline') {
    if (!outage) {
      outage = { startedAt: now, lastAttempt: 0 }
      addEvent({
        type: 'disconnected',
        at: now,
        automatic: health.state !== 'offline',
        detail: health.lastError,
      })
    }
    if (health.state === 'reconnecting' && !health.nextRetryAt && health.attempt > 1 && outage.lastAttempt < health.attempt) {
      outage = { ...outage, lastAttempt: health.attempt }
      addEvent({ type: 'retry', at: now, attempt: health.attempt })
    }
  } else if (health.state === 'live' && outage) {
    addEvent({ type: 'recovered', at: now, downtimeMs: Math.max(0, now - outage.startedAt) })
    outage = undefined
  }

  if (!changed) return session
  const destination = { ...previous, name: health.name, events, outage, nextEventId }
  const destinations = index === -1
    ? [...session.destinations, destination]
    : session.destinations.map((item, itemIndex) => itemIndex === index ? destination : item)
  return { ...session, destinations }
}

export function getRecoverySummary(destination: DestinationRecovery, sessionEndedAt?: number, now = Date.now()): RecoverySummary {
  const recovered = destination.events.filter((event) => event.type === 'recovered')
  const completedDowntime = recovered.reduce((total, event) => total + (event.downtimeMs ?? 0), 0)
  const outageDowntime = destination.outage
    ? Math.max(0, (sessionEndedAt ?? now) - destination.outage.startedAt)
    : 0
  return {
    disconnects: destination.events.filter((event) => event.type === 'disconnected').length,
    retries: destination.events.filter((event) => event.type === 'retry').length,
    recoveries: recovered.length,
    downtimeMs: completedDowntime + outageDowntime,
    active: Boolean(destination.outage && !sessionEndedAt),
    unresolvedAtStop: Boolean(destination.outage && sessionEndedAt),
  }
}

export function formatRecoveryDuration(milliseconds: number) {
  const safe = Math.max(0, Math.round(milliseconds))
  if (safe < 1000) return `${safe} ms`
  if (safe < 60_000) return `${(safe / 1000).toFixed(1)} s`
  const seconds = Math.floor(safe / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const remainder = seconds % 60
  return hours
    ? `${hours}h ${String(minutes).padStart(2, '0')}m ${String(remainder).padStart(2, '0')}s`
    : `${minutes}m ${String(remainder).padStart(2, '0')}s`
}

export function readRecoverySessions(value: string | null): RecoverySession[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((session): session is RecoverySession => (
      session && typeof session.id === 'string' && typeof session.startedAt === 'number' && Array.isArray(session.destinations)
    )).slice(0, MAX_RECOVERY_SESSIONS).map((session) => ({
      ...session,
      endedAt: session.endedAt ?? Date.now(),
      destinations: session.destinations.map((destination) => ({
        ...destination,
        events: Array.isArray(destination.events) ? destination.events.slice(-MAX_EVENTS_PER_DESTINATION) : [],
        nextEventId: typeof destination.nextEventId === 'number' ? destination.nextEventId : 1,
      })),
    }))
  } catch {
    return []
  }
}
