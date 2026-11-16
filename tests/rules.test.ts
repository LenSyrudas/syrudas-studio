import assert from 'node:assert/strict'
import test from 'node:test'
import { cooldownActive, createRule, describeTrigger, evaluateConditions, matchTrigger, validateRules, type RuleSnapshot } from '../src/rules.ts'

const snapshot = (overrides: Partial<RuleSnapshot> = {}): RuleSnapshot => ({
  activeSceneId: 'main',
  verticalActiveSceneId: 'vertical-main',
  streaming: false,
  recording: false,
  sources: [{ id: 'mic-1', muted: false }],
  ...overrides,
})

test('rule creation applies safe defaults', () => {
  const rule = createRule({ name: 'Go live scene' })
  assert.equal(rule.enabled, true)
  assert.equal(rule.cooldownSeconds, 2)
  assert.equal(rule.trigger.type, 'scene.changed')
  assert.deepEqual(rule.actions, [])
})

test('triggers match their events with parameters', () => {
  const sceneRule = createRule({ trigger: { type: 'scene.changed', sceneId: 'starting' } })
  assert.equal(matchTrigger(sceneRule, { type: 'scene.changed', sceneId: 'starting', at: 1 }), true)
  assert.equal(matchTrigger(sceneRule, { type: 'scene.changed', sceneId: 'main', at: 1 }), false)
  const anyScene = createRule({ trigger: { type: 'scene.changed' } })
  assert.equal(matchTrigger(anyScene, { type: 'scene.changed', sceneId: 'anything', at: 1 }), true)

  const keyword = createRule({ trigger: { type: 'chat.keyword', keyword: '!CLIP' } })
  assert.equal(matchTrigger(keyword, { type: 'chat.keyword', messageText: 'mods !clip that', at: 1 }), true)
  assert.equal(matchTrigger(keyword, { type: 'chat.keyword', messageText: 'hello', at: 1 }), false)

  const timed = createRule({ trigger: { type: 'time.ofDay', timeOfDay: '19:30' } })
  const at = new Date('2026-11-15T19:30:00').getTime()
  assert.equal(matchTrigger(timed, { type: 'time.ofDay', at }), true)
  assert.equal(matchTrigger(timed, { type: 'time.ofDay', at: new Date('2026-11-15T19:31:00').getTime() }), false)
})

test('conditions all gate the run', () => {
  const rule = createRule({
    trigger: { type: 'record.started' },
    conditions: [
      { type: 'stream.is', on: true },
      { type: 'scene.isNot', sceneId: 'brb' },
      { type: 'source.muted', sourceId: 'mic-1', on: false },
    ],
  })
  assert.equal(evaluateConditions(rule, snapshot({ streaming: true })), true)
  assert.equal(evaluateConditions(rule, snapshot({ streaming: false })), false)
  assert.equal(evaluateConditions(rule, snapshot({ streaming: true, activeSceneId: 'brb' })), false)
  assert.equal(evaluateConditions(rule, snapshot({ streaming: true, sources: [{ id: 'mic-1', muted: true }] })), false)
})

test('cooldown blocks immediate re-fires', () => {
  const rule = createRule({ cooldownSeconds: 10, lastRunAt: 100_000 })
  assert.equal(cooldownActive(rule, 105_000), true)
  assert.equal(cooldownActive(rule, 111_000), false)
  assert.equal(cooldownActive(createRule({}), 1), false)
})

test('validation normalizes, clamps, and drops dead references', () => {
  const scenes = [{ id: 'main', name: 'Main', background: '#111820', layers: [{ id: 'layer-1', name: 'Title', type: 'text' as const, x: 0, y: 0, width: 100, height: 40, rotation: 0, opacity: 1, visible: true, locked: false }] }]
  const rules = validateRules([
    {
      id: 'rule 1!', name: 'Validated', trigger: { type: 'timer.interval', intervalSeconds: 99999 },
      conditions: [{ type: 'bogus' }, { type: 'scene.is', sceneId: 'missing-scene' }],
      actions: [
        { type: 'scene.switch', sceneId: 'main', canvas: 'vertical' },
        { type: 'layer.show', layerId: 'missing-layer' },
        { type: 'source.volume', sourceId: 'mic-1', volume: 500 },
        { type: 'rm.rf' },
      ],
      cooldownSeconds: 0,
    },
  ], scenes as never, [])
  assert.equal(rules.length, 1)
  assert.equal(rules[0].id, 'rule-1-')
  assert.equal(rules[0].trigger.intervalSeconds, 3600)
  assert.equal(rules[0].cooldownSeconds, 2)
  assert.deepEqual(rules[0].conditions, [])
  assert.equal(rules[0].actions.length, 2)
  assert.equal(rules[0].actions[0].sceneId, 'main')
  assert.equal(rules[0].actions[1].volume, 100)
})

test('validation tolerates garbage input', () => {
  assert.deepEqual(validateRules(null), [])
  assert.deepEqual(validateRules('rules'), [])
  assert.equal(validateRules([{ trigger: { type: 'time.ofDay', timeOfDay: '99:99' } }])[0].trigger.timeOfDay, undefined)
  assert.equal(validateRules(new Array(100).fill({})).length, 64)
})

test('trigger summaries stay human-readable', () => {
  assert.equal(describeTrigger(createRule({ trigger: { type: 'timer.interval', intervalSeconds: 30 } }), () => 'X'), 'Every 30 seconds')
  assert.equal(describeTrigger(createRule({ trigger: { type: 'chat.keyword', keyword: '!clip' } }), () => 'X'), 'When chat says “!clip”')
})
