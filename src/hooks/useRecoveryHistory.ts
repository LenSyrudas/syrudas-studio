import { useCallback, useEffect, useRef, useState } from 'react'
import type { DestinationHealth } from '../types/native'
import {
  createRecoverySession,
  MAX_RECOVERY_SESSIONS,
  readRecoverySessions,
  RECOVERY_HISTORY_STORAGE_KEY,
  recordDestinationHealth,
  type RecoverySession,
} from '../recoveryHistory'

export function useRecoveryHistory() {
  const [sessions, setSessions] = useState<RecoverySession[]>(() => readRecoverySessions(localStorage.getItem(RECOVERY_HISTORY_STORAGE_KEY)))
  const [activeId, setActiveId] = useState<string | null>(null)
  const activeRef = useRef<RecoverySession | null>(null)

  useEffect(() => {
    localStorage.setItem(RECOVERY_HISTORY_STORAGE_KEY, JSON.stringify(sessions))
  }, [sessions])

  const commit = useCallback((session: RecoverySession) => {
    activeRef.current = session
    setSessions((current) => [session, ...current.filter((item) => item.id !== session.id)].slice(0, MAX_RECOVERY_SESSIONS))
  }, [])

  const beginSession = useCallback((destinations: Array<{ id: string; name: string }>) => {
    const now = Date.now()
    if (activeRef.current && !activeRef.current.endedAt) commit({ ...activeRef.current, endedAt: now })
    const session = createRecoverySession(destinations, now)
    commit(session)
    setActiveId(session.id)
    return session.id
  }, [commit])

  const recordHealth = useCallback((health: DestinationHealth[] = []) => {
    const active = activeRef.current
    if (!active || active.endedAt) return
    const next = health.reduce((session, item) => recordDestinationHealth(session, item), active)
    if (next !== active) commit(next)
  }, [commit])

  const endSession = useCallback(() => {
    const active = activeRef.current
    if (active && !active.endedAt) commit({ ...active, endedAt: Date.now() })
    setActiveId(null)
  }, [commit])

  const clearHistory = useCallback(() => {
    if (activeRef.current && !activeRef.current.endedAt) return false
    activeRef.current = null
    setActiveId(null)
    setSessions([])
    return true
  }, [])

  return { sessions, activeId, beginSession, recordHealth, endSession, clearHistory }
}
