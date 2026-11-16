import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { createProject, validateProject, type ProjectSnapshot } from '../project'
import { importObsProject } from '../obsImport'
import { extensionLayers, parseExtension, type SyrudasExtension } from '../extensions'
import type { useStudio } from './useStudio'
import type { StudioRule } from '../rules'
import type { Scene } from '../types/studio'

export interface ProjectExtras {
  verticalScenes?: Scene[]
  verticalActiveSceneId?: string
  rules?: StudioRule[]
}

export function useProjectManager(
  studio: ReturnType<typeof useStudio>,
  projectName: string,
  setProjectName: (name: string) => void,
  extras?: { getExtras: () => ProjectExtras; restoreExtras: (snapshot: ProjectSnapshot) => void },
) {
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<string[]>([])
  const [lastImported, setLastImported] = useState('')
  const [extensions, setExtensions] = useState<SyrudasExtension[]>(() => {
    try { return (JSON.parse(localStorage.getItem('emit-extensions') ?? '[]') as unknown[]).map(parseExtension) } catch { return [] }
  })
  const [remote, setRemote] = useState<{ enabled: boolean; url: string; token: string; busy: boolean }>({ enabled: false, url: '', token: '', busy: false })

  useEffect(() => { localStorage.setItem('syrudas-project-name', projectName) }, [projectName])
  useEffect(() => { localStorage.setItem('emit-extensions', JSON.stringify(extensions)) }, [extensions])
  useEffect(() => () => { void window.syrudasNative?.stopRemote() }, [])

  const exportProject = useCallback(async () => {
    setBusy(true)
    try {
      const project = createProject({ ...studio, name: projectName, ...extras?.getExtras() })
      const content = JSON.stringify(project, null, 2)
      if (window.syrudasNative) {
        const result = await window.syrudasNative.exportProject(content)
        if (result.ok) toast.success(`Portable project saved to ${result.path}`)
        else if (!result.canceled) throw new Error(result.error)
      } else {
        const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
        const anchor = document.createElement('a')
        anchor.href = url; anchor.download = `${projectName.replace(/[^a-z0-9_-]+/gi, '-') || 'syrudas-project'}.syrudas.json`; anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
        toast.success('Portable project downloaded')
      }
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Project export failed') } finally { setBusy(false) }
  }, [projectName, studio, extras])

  const importContent = useCallback(async (content: string, assets: Record<string, { name: string; mime: string; data: string }>, name: string) => {
    const raw: unknown = JSON.parse(content)
    if (raw && typeof raw === 'object' && (raw as Record<string, unknown>).format === 'syrudas-extension') {
      const extension = parseExtension(raw)
      studio.addExtensionLayers(extension.id, extensionLayers(extension))
      setExtensions((current) => [...current.filter((item) => item.id !== extension.id), extension])
      setReport([`${extension.name} v${extension.version}: ${extension.widgets.length} validated widgets installed into the active scene. No executable code was loaded.`])
    } else if (raw && typeof raw === 'object' && (raw as Record<string, unknown>).format === 'syrudas-project') {
      const project = validateProject(raw)
      await studio.restoreProject(project)
      extras?.restoreExtras(project)
      setProjectName(project.name)
      setReport([`Restored ${project.scenes.length} scenes${project.verticalScenes ? ` and ${project.verticalScenes.length} vertical scenes` : ''}${project.rules?.length ? ` with ${project.rules.length} automation rules` : ''}. Reconnect cameras, microphones, and displays before going live. Stream keys and platform tokens are never included.`])
    } else {
      const result = importObsProject(raw, assets)
      await studio.restoreProject(result.project)
      setProjectName(result.project.name)
      setReport([`Imported ${result.project.scenes.length} OBS scenes using a 1920 × 1080 composition. Review scale, crop, fonts, and device mappings before publishing.`, ...result.report])
    }
    setLastImported(name)
    toast.success('Import completed — review the migration report')
  }, [setProjectName, studio, extras])

  const importProject = useCallback(async (file?: File) => {
    setBusy(true)
    try {
      if (window.syrudasNative && !file) {
        const result = await window.syrudasNative.importProject()
        if (!result.ok) { if (!result.canceled) throw new Error(result.error); return }
        await importContent(result.content!, result.assets ?? {}, result.path ?? 'Imported project')
      } else if (file) {
        if (file.size > 512 * 1024 * 1024) throw new Error('Project files must be smaller than 512 MB')
        const raw: unknown = JSON.parse(await file.text())
        const assets: Record<string, { name: string; mime: string; data: string }> = {}
        if (!(raw && typeof raw === 'object' && 'format' in raw)) throw new Error('OBS asset imports require the Windows app so local files can be explicitly authorized')
        await importContent(JSON.stringify(raw), assets, file.name)
      }
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Import failed', { duration: 8000 }) } finally { setBusy(false) }
  }, [importContent])

  const toggleExtension = useCallback((extension: SyrudasExtension, enabled: boolean) => {
    if (enabled) studio.addExtensionLayers(extension.id, extensionLayers(extension))
    else studio.removeExtensionLayers(extension.id)
    toast.success(`${extension.name} ${enabled ? 'enabled in this scene' : 'removed from all scenes'}`)
  }, [studio])

  const toggleRemote = useCallback(async () => {
    if (!window.syrudasNative) { toast.error('Remote control requires the Windows app'); return }
    setRemote((current) => ({ ...current, busy: true }))
    try {
      const result = remote.enabled ? await window.syrudasNative.stopRemote() : await window.syrudasNative.startRemote()
      if (!result.ok) throw new Error(result.error)
      setRemote({ enabled: !remote.enabled, url: 'url' in result && typeof result.url === 'string' ? result.url : '', token: 'token' in result && typeof result.token === 'string' ? result.token : '', busy: false })
    } catch (error) { setRemote((current) => ({ ...current, busy: false })); toast.error(error instanceof Error ? error.message : 'Remote control failed') }
  }, [remote.enabled])

  return { busy, report, lastImported, extensions, remote, exportProject, importProject, toggleExtension, toggleRemote }
}
