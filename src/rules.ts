import type { Scene } from './types/studio'

/**
 * Aitum-style automation rules: a trigger fires on a studio event, optional
 * conditions gate the run, and an ordered action list executes against the
 * studio. Everything in this module is pure so it can be unit-tested and
 * validated during project import without a running UI.
 */

export type RuleTriggerType =
  | 'stream.started'
  | 'stream.stopped'
  | 'record.started'
  | 'record.stopped'
  | 'scene.changed'
  | 'timer.interval'
  | 'time.ofDay'
  | 'chat.keyword'
  | 'destination.offline'
  | 'destination.recovered'

export type RuleConditionType = 'scene.is' | 'scene.isNot' | 'stream.is' | 'record.is' | 'source.muted'

export type RuleActionType =
  | 'scene.switch'
  | 'layer.show'
  | 'layer.hide'
  | 'layer.toggle'
  | 'source.mute'
  | 'source.unmute'
  | 'source.volume'
  | 'record.start'
  | 'record.stop'
  | 'stream.start'
  | 'stream.stop'
  | 'notify'
  | 'wait'

export interface RuleTrigger {
  type: RuleTriggerType
  /** scene.changed: only fire for this scene; empty means any scene */
  sceneId?: string
  /** timer.interval: seconds between fires (5–3600) */
  intervalSeconds?: number
  /** time.ofDay: local HH:MM (24h) */
  timeOfDay?: string
  /** chat.keyword: case-insensitive substring match */
  keyword?: string
}

export interface RuleCondition {
  type: RuleConditionType
  sceneId?: string
  on?: boolean
  sourceId?: string
}

export interface RuleAction {
  type: RuleActionType
  sceneId?: string
  layerId?: string
  sourceId?: string
  volume?: number
  message?: string
  delayMs?: number
  canvas?: 'main' | 'vertical'
}

export interface StudioRule {
  id: string
  name: string
  enabled: boolean
  trigger: RuleTrigger
  conditions: RuleCondition[]
  actions: RuleAction[]
  /** Minimum seconds between runs of this rule (2–3600). */
  cooldownSeconds: number
  lastRunAt?: number
  runCount: number
}

export interface RuleEvent {
  type: RuleTriggerType
  sceneId?: string
  messageText?: string
  at: number
}

export interface RuleSnapshot {
  /** Active (program) scene on the main canvas. */
  activeSceneId: string
  verticalActiveSceneId: string
  streaming: boolean
  recording: boolean
  sources: Array<{ id: string; muted: boolean }>
}

const TRIGGER_TYPES: RuleTriggerType[] = ['stream.started', 'stream.stopped', 'record.started', 'record.stopped', 'scene.changed', 'timer.interval', 'time.ofDay', 'chat.keyword', 'destination.offline', 'destination.recovered']
const CONDITION_TYPES: RuleConditionType[] = ['scene.is', 'scene.isNot', 'stream.is', 'record.is', 'source.muted']
const ACTION_TYPES: RuleActionType[] = ['scene.switch', 'layer.show', 'layer.hide', 'layer.toggle', 'source.mute', 'source.unmute', 'source.volume', 'record.start', 'record.stop', 'stream.start', 'stream.stop', 'notify', 'wait']

const clamp = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
const text = (value: unknown, fallback = '', max = 200) => typeof value === 'string' ? value.slice(0, max) : fallback

export function createRule(partial: Partial<StudioRule> = {}): StudioRule {
  return {
    id: partial.id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: text(partial.name, 'New rule', 120) || 'New rule',
    enabled: partial.enabled !== false,
    trigger: partial.trigger ?? { type: 'scene.changed' },
    conditions: partial.conditions ?? [],
    actions: partial.actions ?? [],
    cooldownSeconds: clamp(partial.cooldownSeconds, 2, 2, 3600),
    lastRunAt: typeof partial.lastRunAt === 'number' ? partial.lastRunAt : undefined,
    runCount: clamp(partial.runCount, 0, 0, 1_000_000),
  }
}

export function validateRules(raw: unknown, scenes: Scene[] = [], verticalScenes: Scene[] = []): StudioRule[] {
  if (!Array.isArray(raw)) return []
  const sceneIds = new Set([...scenes, ...verticalScenes].map((scene) => scene.id))
  const layerIds = new Set([...scenes, ...verticalScenes].flatMap((scene) => scene.layers.map((layer) => layer.id)))
  return raw.slice(0, 64).map((entry, index) => {
    const value = (entry ?? {}) as Record<string, unknown>
    const rawTrigger = (value.trigger ?? {}) as Record<string, unknown>
    const triggerType = TRIGGER_TYPES.includes(rawTrigger.type as RuleTriggerType) ? rawTrigger.type as RuleTriggerType : 'scene.changed'
    const trigger: RuleTrigger = { type: triggerType }
    if (triggerType === 'scene.changed') trigger.sceneId = text(rawTrigger.sceneId, '', 120) || undefined
    if (triggerType === 'timer.interval') trigger.intervalSeconds = clamp(rawTrigger.intervalSeconds, 60, 5, 3600)
    if (triggerType === 'time.ofDay') {
      const timeOfDay = text(rawTrigger.timeOfDay, '', 5)
      if (/^([01]\d|2[0-3]):[0-5]\d$/.test(timeOfDay)) trigger.timeOfDay = timeOfDay
    }
    if (triggerType === 'chat.keyword') trigger.keyword = text(rawTrigger.keyword, '', 80) || undefined
    const conditions = (Array.isArray(value.conditions) ? value.conditions : []).slice(0, 8).flatMap((entry2): RuleCondition[] => {
      const item = (entry2 ?? {}) as Record<string, unknown>
      if (!CONDITION_TYPES.includes(item.type as RuleConditionType)) return []
      return [{
        type: item.type as RuleConditionType,
        sceneId: text(item.sceneId, '', 120) || undefined,
        on: item.on === true,
        sourceId: text(item.sourceId, '', 120) || undefined,
      }]
    })
    const actions = (Array.isArray(value.actions) ? value.actions : []).slice(0, 16).flatMap((entry2): RuleAction[] => {
      const item = (entry2 ?? {}) as Record<string, unknown>
      if (!ACTION_TYPES.includes(item.type as RuleActionType)) return []
      return [{
        type: item.type as RuleActionType,
        sceneId: text(item.sceneId, '', 120) || undefined,
        layerId: text(item.layerId, '', 120) || undefined,
        sourceId: text(item.sourceId, '', 120) || undefined,
        volume: clamp(item.volume, 72, 0, 100),
        message: text(item.message, '', 200) || undefined,
        delayMs: clamp(item.delayMs, 500, 100, 30_000),
        canvas: item.canvas === 'vertical' ? 'vertical' : 'main',
      }]
    })
    // Drop references to scenes/layers that no longer exist instead of failing the import.
    if (trigger.sceneId && sceneIds.size && !sceneIds.has(trigger.sceneId)) trigger.sceneId = undefined
    return createRule({
      id: text(value.id, `rule-${index + 1}`, 100).replace(/[^a-zA-Z0-9_-]/g, '-') || `rule-${index + 1}`,
      name: text(value.name, `Rule ${index + 1}`, 120),
      enabled: value.enabled !== false,
      trigger,
      conditions: conditions.filter((condition) => !condition.sceneId || !sceneIds.size || sceneIds.has(condition.sceneId)),
      actions: actions.filter((action) => (!action.sceneId || !sceneIds.size || sceneIds.has(action.sceneId)) && (!action.layerId || !layerIds.size || layerIds.has(action.layerId))),
      cooldownSeconds: clamp(value.cooldownSeconds, 2, 2, 3600),
      lastRunAt: typeof value.lastRunAt === 'number' ? value.lastRunAt : undefined,
      runCount: clamp(value.runCount, 0, 0, 1_000_000),
    })
  })
}

/** True when the event satisfies the rule's trigger configuration. */
export function matchTrigger(rule: StudioRule, event: RuleEvent): boolean {
  const trigger = rule.trigger
  if (trigger.type !== event.type) return false
  switch (trigger.type) {
    case 'scene.changed':
      return !trigger.sceneId || trigger.sceneId === event.sceneId
    case 'chat.keyword':
      return Boolean(trigger.keyword && event.messageText?.toLowerCase().includes(trigger.keyword.toLowerCase()))
    case 'time.ofDay': {
      if (!trigger.timeOfDay) return false
      const date = new Date(event.at)
      const current = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
      return current === trigger.timeOfDay
    }
    default:
      return true
  }
}

/** All conditions must pass for the rule to run. */
export function evaluateConditions(rule: StudioRule, snapshot: RuleSnapshot): boolean {
  return rule.conditions.every((condition) => {
    switch (condition.type) {
      case 'scene.is':
        return !condition.sceneId || snapshot.activeSceneId === condition.sceneId || snapshot.verticalActiveSceneId === condition.sceneId
      case 'scene.isNot':
        return !condition.sceneId || (snapshot.activeSceneId !== condition.sceneId && snapshot.verticalActiveSceneId !== condition.sceneId)
      case 'stream.is':
        return snapshot.streaming === Boolean(condition.on)
      case 'record.is':
        return snapshot.recording === Boolean(condition.on)
      case 'source.muted': {
        const source = snapshot.sources.find((item) => item.id === condition.sourceId)
        return source ? source.muted === Boolean(condition.on) : false
      }
      default:
        return false
    }
  })
}

/** Cooldown gate: a rule may not run again within its cooldown window. */
export function cooldownActive(rule: StudioRule, now: number): boolean {
  return typeof rule.lastRunAt === 'number' && now - rule.lastRunAt < rule.cooldownSeconds * 1000
}

/** Human-readable summaries for the rules list. */
export function describeTrigger(rule: StudioRule, sceneName: (id?: string) => string): string {
  switch (rule.trigger.type) {
    case 'stream.started': return 'When the stream goes live'
    case 'stream.stopped': return 'When the stream stops'
    case 'record.started': return 'When recording starts'
    case 'record.stopped': return 'When recording stops'
    case 'scene.changed': return rule.trigger.sceneId ? `When scene becomes ${sceneName(rule.trigger.sceneId)}` : 'When any scene changes'
    case 'timer.interval': return `Every ${rule.trigger.intervalSeconds ?? 60} seconds`
    case 'time.ofDay': return `Every day at ${rule.trigger.timeOfDay ?? '00:00'}`
    case 'chat.keyword': return `When chat says “${rule.trigger.keyword ?? ''}”`
    case 'destination.offline': return 'When an output goes offline'
    case 'destination.recovered': return 'When an output recovers'
  }
}

export function describeAction(action: RuleAction, sceneName: (id?: string) => string, layerName: (id?: string) => string, sourceName: (id?: string) => string): string {
  const canvas = action.canvas === 'vertical' ? ' (vertical)' : ''
  switch (action.type) {
    case 'scene.switch': return `Switch${canvas} to ${sceneName(action.sceneId)}`
    case 'layer.show': return `Show ${layerName(action.layerId)}${canvas}`
    case 'layer.hide': return `Hide ${layerName(action.layerId)}${canvas}`
    case 'layer.toggle': return `Toggle ${layerName(action.layerId)}${canvas}`
    case 'source.mute': return `Mute ${sourceName(action.sourceId)}`
    case 'source.unmute': return `Unmute ${sourceName(action.sourceId)}`
    case 'source.volume': return `Set ${sourceName(action.sourceId)} to ${action.volume ?? 72}%`
    case 'record.start': return 'Start recording'
    case 'record.stop': return 'Stop recording'
    case 'stream.start': return 'Go live'
    case 'stream.stop': return 'Stop the stream'
    case 'notify': return `Notify: ${action.message ?? ''}`
    case 'wait': return `Wait ${((action.delayMs ?? 500) / 1000).toFixed(1)}s`
  }
}
