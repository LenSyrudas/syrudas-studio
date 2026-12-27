import { useState } from 'react'
import { Copy, Plus, Trash2, Workflow, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Switch } from './ui/switch'
import {
  createRule, describeAction, describeTrigger,
  type RuleAction, type RuleActionType, type RuleCondition, type RuleConditionType,
  type RuleTriggerType, type StudioRule,
} from '../rules'
import type { MediaSource, Scene } from '../types/studio'

const TRIGGER_OPTIONS: Array<{ value: RuleTriggerType; label: string }> = [
  { value: 'stream.started', label: 'Stream goes live' },
  { value: 'stream.stopped', label: 'Stream stops' },
  { value: 'record.started', label: 'Recording starts' },
  { value: 'record.stopped', label: 'Recording stops' },
  { value: 'scene.changed', label: 'Scene changes' },
  { value: 'timer.interval', label: 'Every N seconds' },
  { value: 'time.ofDay', label: 'At a time of day' },
  { value: 'chat.keyword', label: 'Chat message contains' },
  { value: 'destination.offline', label: 'An output goes offline' },
  { value: 'destination.recovered', label: 'An output recovers' },
]

const CONDITION_OPTIONS: Array<{ value: RuleConditionType; label: string }> = [
  { value: 'scene.is', label: 'Scene is' },
  { value: 'scene.isNot', label: 'Scene is not' },
  { value: 'stream.is', label: 'Streaming is' },
  { value: 'record.is', label: 'Recording is' },
  { value: 'source.muted', label: 'Source muted is' },
]

const ACTION_OPTIONS: Array<{ value: RuleActionType; label: string }> = [
  { value: 'scene.switch', label: 'Switch scene' },
  { value: 'layer.show', label: 'Show layer' },
  { value: 'layer.hide', label: 'Hide layer' },
  { value: 'layer.toggle', label: 'Toggle layer' },
  { value: 'source.mute', label: 'Mute source' },
  { value: 'source.unmute', label: 'Unmute source' },
  { value: 'source.volume', label: 'Set source volume' },
  { value: 'record.start', label: 'Start recording' },
  { value: 'record.stop', label: 'Stop recording' },
  { value: 'stream.start', label: 'Go live' },
  { value: 'stream.stop', label: 'Stop stream' },
  { value: 'wait', label: 'Wait' },
  { value: 'notify', label: 'Show notification' },
]

interface RulesPanelProps {
  rules: StudioRule[]
  scenes: Scene[]
  verticalScenes: Scene[]
  sources: MediaSource[]
  onSave: (rule: StudioRule) => void
  onDelete: (id: string) => void
  onDuplicate: (id: string) => void
}

export function RulesPanel({ rules, scenes, verticalScenes, sources, onSave, onDelete, onDuplicate }: RulesPanelProps) {
  const [editing, setEditing] = useState<StudioRule | null>(null)
  const allScenes = [...scenes, ...verticalScenes]
  const allLayers = allScenes.flatMap((scene) => scene.layers)
  const sceneName = (id?: string) => allScenes.find((scene) => scene.id === id)?.name ?? 'any scene'
  const layerName = (id?: string) => allLayers.find((layer) => layer.id === id)?.name ?? 'layer'
  const sourceName = (id?: string) => sources.find((source) => source.id === id)?.name ?? 'source'

  const openNew = () => setEditing(createRule({ name: `Rule ${rules.length + 1}` }))
  const patch = (next: Partial<StudioRule>) => setEditing((current) => current ? { ...current, ...next } : current)
  const patchCondition = (index: number, next: Partial<RuleCondition>) => setEditing((current) => current ? { ...current, conditions: current.conditions.map((item, i) => i === index ? { ...item, ...next } : item) } : current)
  const patchAction = (index: number, next: Partial<RuleAction>) => setEditing((current) => current ? { ...current, actions: current.actions.map((item, i) => i === index ? { ...item, ...next } : item) } : current)

  return (
    <>
      <section className="property-section rules-section">
        <div className="recovery-history-heading">
          <span><Workflow size={13} /> AUTOMATION RULES</span>
          <button type="button" onClick={openNew} aria-label="Add rule"><Plus size={12} /> Add</button>
        </div>
        {!rules.length ? (
          <div className="recovery-history-empty"><Workflow size={16} /><p>No rules yet. Automate scene switches, mutes, and stream actions on triggers like going live, timers, or chat keywords.</p></div>
        ) : (
          <div className="rule-list">{rules.map((rule) => (
            <div className={`rule-row ${rule.enabled ? '' : 'disabled'}`} key={rule.id}>
              <button className="rule-open" onClick={() => setEditing({ ...rule, trigger: { ...rule.trigger }, conditions: rule.conditions.map((item) => ({ ...item })), actions: rule.actions.map((item) => ({ ...item })) })}>
                <b>{rule.name}</b>
                <small>{describeTrigger(rule, sceneName)}</small>
                <small>{rule.actions.length ? rule.actions.map((action) => describeAction(action, sceneName, layerName, sourceName)).join(' → ') : 'No actions yet'}{rule.runCount ? ` · ran ${rule.runCount}×` : ''}</small>
              </button>
              <Switch aria-label={`Enable ${rule.name}`} checked={rule.enabled} onCheckedChange={(enabled) => onSave({ ...rule, enabled })} />
              <button className="scene-more" aria-label={`Duplicate ${rule.name}`} onClick={() => onDuplicate(rule.id)}><Copy size={13} /></button>
              <button className="scene-more" aria-label={`Delete ${rule.name}`} onClick={() => onDelete(rule.id)}><Trash2 size={13} /></button>
            </div>
          ))}</div>
        )}
        <p className="recovery-storage-note">Rules run locally in the studio. A per-rule cooldown (min 2s) and chain-depth guard prevent loops.</p>
      </section>

      <Dialog open={Boolean(editing)} onOpenChange={(open) => { if (!open) setEditing(null) }}>
        <DialogContent className="emit-dialog rules-editor">
          <DialogHeader>
            <DialogTitle><Workflow size={19} /> {editing?.name ?? 'Rule'}</DialogTitle>
            <DialogDescription>Trigger → conditions → actions. Conditions must all pass for the actions to run.</DialogDescription>
          </DialogHeader>
          {editing && (
            <div className="modal-fields rules-editor-fields">
              <label>Rule name<input value={editing.name} onChange={(event) => patch({ name: event.target.value })} maxLength={120} /></label>

              <div className="rule-block">
                <span className="rule-block-label">TRIGGER</span>
                <Select value={editing.trigger.type} onValueChange={(type) => patch({ trigger: { type: type as RuleTriggerType } })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{TRIGGER_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
                </Select>
                {editing.trigger.type === 'scene.changed' && (
                  <Select value={editing.trigger.sceneId ?? '__any-scene__'} onValueChange={(sceneId) => patch({ trigger: { ...editing.trigger, sceneId: sceneId === '__any-scene__' ? undefined : sceneId } })}>
                    <SelectTrigger><SelectValue placeholder="Any scene" /></SelectTrigger>
                    <SelectContent><SelectItem value="__any-scene__">Any scene</SelectItem>{allScenes.map((scene) => <SelectItem key={scene.id} value={scene.id}>{scene.name}</SelectItem>)}</SelectContent>
                  </Select>
                )}
                {editing.trigger.type === 'timer.interval' && (
                  <label>Seconds between runs<input type="number" min={5} max={3600} value={editing.trigger.intervalSeconds ?? 60} onChange={(event) => patch({ trigger: { ...editing.trigger, intervalSeconds: Math.max(5, Math.min(3600, Number(event.target.value) || 60)) } })} /></label>
                )}
                {editing.trigger.type === 'time.ofDay' && (
                  <label>Local time<input type="time" value={editing.trigger.timeOfDay ?? '20:00'} onChange={(event) => patch({ trigger: { ...editing.trigger, timeOfDay: event.target.value } })} /></label>
                )}
                {editing.trigger.type === 'chat.keyword' && (
                  <label>Keyword or phrase<input value={editing.trigger.keyword ?? ''} maxLength={80} placeholder="!clip" onChange={(event) => patch({ trigger: { ...editing.trigger, keyword: event.target.value } })} /></label>
                )}
              </div>

              <div className="rule-block">
                <span className="rule-block-label">CONDITIONS <button type="button" onClick={() => patch({ conditions: [...editing.conditions, { type: 'stream.is', on: true }] })}><Plus size={11} /> Add</button></span>
                {!editing.conditions.length && <small className="rule-hint">Optional — every condition must pass.</small>}
                {editing.conditions.map((condition, index) => (
                  <div className="rule-item" key={index}>
                    <Select value={condition.type} onValueChange={(type) => patchCondition(index, { type: type as RuleConditionType })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{CONDITION_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
                    </Select>
                    {(condition.type === 'scene.is' || condition.type === 'scene.isNot') && (
                      <Select value={condition.sceneId ?? ''} onValueChange={(sceneId) => patchCondition(index, { sceneId: sceneId || undefined })}>
                        <SelectTrigger><SelectValue placeholder="Scene" /></SelectTrigger>
                        <SelectContent>{allScenes.map((scene) => <SelectItem key={scene.id} value={scene.id}>{scene.name}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    {condition.type === 'source.muted' && (
                      <Select value={condition.sourceId ?? ''} onValueChange={(sourceId) => patchCondition(index, { sourceId: sourceId || undefined })}>
                        <SelectTrigger><SelectValue placeholder="Source" /></SelectTrigger>
                        <SelectContent>{sources.map((source) => <SelectItem key={source.id} value={source.id}>{source.name}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    {(condition.type === 'stream.is' || condition.type === 'record.is' || condition.type === 'source.muted') && (
                      <Select value={condition.on ? 'on' : 'off'} onValueChange={(value) => patchCondition(index, { on: value === 'on' })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="on">On</SelectItem><SelectItem value="off">Off</SelectItem></SelectContent>
                      </Select>
                    )}
                    <button className="scene-more" aria-label="Remove condition" onClick={() => patch({ conditions: editing.conditions.filter((_, i) => i !== index) })}><X size={13} /></button>
                  </div>
                ))}
              </div>

              <div className="rule-block">
                <span className="rule-block-label">ACTIONS <button type="button" onClick={() => patch({ actions: [...editing.actions, { type: 'notify', message: 'Rule fired' }] })}><Plus size={11} /> Add</button></span>
                {!editing.actions.length && <small className="rule-hint">Actions run in order.</small>}
                {editing.actions.map((action, index) => (
                  <div className="rule-item" key={index}>
                    <Select value={action.type} onValueChange={(type) => patchAction(index, { type: type as RuleActionType })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{ACTION_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
                    </Select>
                    {(action.type === 'scene.switch' || action.type.startsWith('layer.')) && (
                      <Select value={action.canvas ?? 'main'} onValueChange={(canvas) => patchAction(index, { canvas: canvas as 'main' | 'vertical' })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="main">16:9</SelectItem><SelectItem value="vertical">9:16</SelectItem></SelectContent>
                      </Select>
                    )}
                    {action.type === 'scene.switch' && (
                      <Select value={action.sceneId ?? ''} onValueChange={(sceneId) => patchAction(index, { sceneId: sceneId || undefined })}>
                        <SelectTrigger><SelectValue placeholder="Scene" /></SelectTrigger>
                        <SelectContent>{(action.canvas === 'vertical' ? verticalScenes : scenes).map((scene) => <SelectItem key={scene.id} value={scene.id}>{scene.name}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    {action.type.startsWith('layer.') && (
                      <Select value={action.layerId ?? ''} onValueChange={(layerId) => patchAction(index, { layerId: layerId || undefined })}>
                        <SelectTrigger><SelectValue placeholder="Layer" /></SelectTrigger>
                        <SelectContent>{(action.canvas === 'vertical' ? verticalScenes : scenes).flatMap((scene) => scene.layers.map((layer) => <SelectItem key={layer.id} value={layer.id}>{scene.name} / {layer.name}</SelectItem>))}</SelectContent>
                      </Select>
                    )}
                    {(action.type === 'source.mute' || action.type === 'source.unmute' || action.type === 'source.volume') && (
                      <Select value={action.sourceId ?? ''} onValueChange={(sourceId) => patchAction(index, { sourceId: sourceId || undefined })}>
                        <SelectTrigger><SelectValue placeholder="Source" /></SelectTrigger>
                        <SelectContent>{sources.map((source) => <SelectItem key={source.id} value={source.id}>{source.name}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    {action.type === 'source.volume' && (
                      <input type="number" min={0} max={100} value={action.volume ?? 72} aria-label="Volume" onChange={(event) => patchAction(index, { volume: Math.max(0, Math.min(100, Number(event.target.value) || 0)) })} />
                    )}
                    {action.type === 'wait' && (
                      <label>Milliseconds<input type="number" min={100} max={30000} step={100} value={action.delayMs ?? 500} onChange={(event) => patchAction(index, { delayMs: Math.max(100, Math.min(30_000, Number(event.target.value) || 500)) })} /></label>
                    )}
                    {action.type === 'notify' && (
                      <input value={action.message ?? ''} maxLength={200} placeholder="Notification text" onChange={(event) => patchAction(index, { message: event.target.value })} />
                    )}
                    <button className="scene-more" aria-label="Remove action" onClick={() => patch({ actions: editing.actions.filter((_, i) => i !== index) })}><X size={13} /></button>
                  </div>
                ))}
              </div>

              <label>Cooldown (seconds)<input type="number" min={2} max={3600} value={editing.cooldownSeconds} onChange={(event) => patch({ cooldownSeconds: Math.max(2, Math.min(3600, Number(event.target.value) || 2)) })} /></label>
            </div>
          )}
          <DialogFooter>
            <button className="secondary-action" onClick={() => setEditing(null)}>Cancel</button>
            <button className="primary-action" disabled={!editing?.actions.length || (editing.trigger.type === 'chat.keyword' && !editing.trigger.keyword?.trim()) || (editing.trigger.type === 'time.ofDay' && !editing.trigger.timeOfDay)} onClick={() => { if (editing) { onSave(editing); setEditing(null) } }}>Save rule</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
