import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { cooldownActive, createRule, evaluateConditions, matchTrigger, validateRules, type RuleAction, type RuleEvent, type RuleSnapshot, type StudioRule } from '../rules'

const STORAGE_KEY = 'emit-rules'
/** Guard against runaway rule chains (rule A switches a scene which fires rule B …). */
const MAX_CHAIN_DEPTH = 8

function loadRules(): StudioRule[] {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved) return validateRules(JSON.parse(saved))
  } catch { /* Invalid saved rules fall back to an empty list. */ }
  return []
}

/**
 * Aitum Rules-style automation engine. The app supplies a state snapshot getter
 * and an action executor; the engine owns triggers, conditions, cooldowns,
 * interval/time-of-day ticking, and loop protection.
 */
export function useRules(
  getSnapshot: () => RuleSnapshot,
  executeAction: (action: RuleAction) => void | Promise<void>,
) {
  const [rules, setRulesState] = useState<StudioRule[]>(loadRules)
  const rulesRef = useRef(rules)
  const executionChain = useRef<Promise<void>>(Promise.resolve())
  const chainDepth = useRef(0)
  const intervalFiredAt = useRef(new Map<string, number>())
  const timeOfDayFiredFor = useRef(new Map<string, string>())

  useEffect(() => { rulesRef.current = rules }, [rules])
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(rules)) } catch { /* Ignore storage pressure. */ }
  }, [rules])

  const setRules = useCallback((next: StudioRule[]) => setRulesState(validateRules(next)), [])
  const saveRule = useCallback((rule: StudioRule) => {
    const validated = createRule(rule)
    setRulesState((current) => current.some((item) => item.id === validated.id)
      ? current.map((item) => item.id === validated.id ? validated : item)
      : [...current, validated])
  }, [])
  const deleteRule = useCallback((id: string) => setRulesState((current) => current.filter((rule) => rule.id !== id)), [])
  const duplicateRule = useCallback((id: string) => {
    setRulesState((current) => {
      const original = current.find((rule) => rule.id === id)
      if (!original) return current
      return [...current, createRule({ ...original, id: undefined, name: `${original.name} copy`, enabled: false, runCount: 0, lastRunAt: undefined })]
    })
  }, [])

  const runRule = useCallback(async (rule: StudioRule) => {
    for (const action of rule.actions) {
      try {
        if (action.type === 'wait') await new Promise((resolve) => window.setTimeout(resolve, action.delayMs ?? 500))
        else await executeAction(action)
      } catch (error) {
        toast.error(`Rule “${rule.name}”: ${error instanceof Error ? error.message : 'an action failed'}`)
      }
    }
  }, [executeAction])

  const dispatch = useCallback((event: RuleEvent) => {
    if (chainDepth.current >= MAX_CHAIN_DEPTH) return
    const now = event.at
    for (const rule of rulesRef.current) {
      if (!rule.enabled || !matchTrigger(rule, event) || cooldownActive(rule, now)) continue
      if (!evaluateConditions(rule, getSnapshot())) continue
      const fired = { ...rule, lastRunAt: now, runCount: rule.runCount + 1 }
      setRulesState((current) => current.map((item) => item.id === rule.id ? fired : item))
      chainDepth.current += 1
      executionChain.current = executionChain.current
        .then(() => runRule(fired))
        .finally(() => { chainDepth.current -= 1 })
    }
  }, [getSnapshot, runRule])

  // Interval and time-of-day triggers tick once per second.
  useEffect(() => {
    const tick = window.setInterval(() => {
      const now = Date.now()
      for (const rule of rulesRef.current) {
        if (!rule.enabled) continue
        if (rule.trigger.type === 'timer.interval') {
          const intervalMs = (rule.trigger.intervalSeconds ?? 60) * 1000
          const last = intervalFiredAt.current.get(rule.id)
          if (last === undefined) {
            // Start the clock when the rule is first seen rather than firing immediately.
            intervalFiredAt.current.set(rule.id, now)
          } else if (now - last >= intervalMs) {
            intervalFiredAt.current.set(rule.id, now)
            dispatch({ type: 'timer.interval', at: now })
          }
        } else if (rule.trigger.type === 'time.ofDay' && rule.trigger.timeOfDay) {
          const date = new Date(now)
          const minuteStamp = `${date.toDateString()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
          if (timeOfDayFiredFor.current.get(rule.id) === minuteStamp) continue
          if (matchTrigger(rule, { type: 'time.ofDay', at: now })) {
            timeOfDayFiredFor.current.set(rule.id, minuteStamp)
            dispatch({ type: 'time.ofDay', at: now })
          }
        }
      }
    }, 1000)
    return () => window.clearInterval(tick)
  }, [dispatch])

  return { rules, setRules, saveRule, deleteRule, duplicateRule, dispatch }
}
