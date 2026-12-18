import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import type { MediaSource } from '../types/studio'
import { destroyAppAudioStream, ensureAppAudioStream, pushAppAudioPcm } from '../appAudioBridge'

/**
 * Runs one syrudas-appaudio helper per connected 'app-audio' media source and
 * feeds the PCM into that source's MediaStream (see appAudioBridge). Capture
 * starts and stops automatically as sources are added, disconnected, or
 * removed; the mixer sees the stream like any microphone or capture device.
 */
export function useAppAudio(sources: MediaSource[], updateSource: (id: string, patch: Partial<MediaSource>) => void) {
  const started = useRef(new Map<string, number>()) // source id -> pid
  const signature = sources.filter((source) => source.type === 'app-audio').map((source) => `${source.id}|${source.appPid ?? 0}|${source.status}`).join('\n')

  useEffect(() => {
    const bridge = window.syrudasNative
    if (!bridge?.startAppAudio) return
    const wanted = new Map(sources.filter((source) => source.type === 'app-audio' && source.status === 'connected' && source.appPid).map((source) => [source.id, source.appPid!]))
    for (const [id] of started.current) {
      if (!wanted.has(id)) {
        void bridge.stopAppAudio(id)
        destroyAppAudioStream(id)
        started.current.delete(id)
      }
    }
    for (const [id, pid] of wanted) {
      if (started.current.get(id) === pid) continue
      if (started.current.has(id)) void bridge.stopAppAudio(id)
      started.current.set(id, pid)
      void bridge.startAppAudio({ id, pid }).then((result) => {
        if (!result.ok) {
          started.current.delete(id)
          toast.error(result.error ?? 'App audio capture could not start')
          updateSource(id, { status: 'disconnected', detail: result.error ?? 'Capture failed' })
        }
      }).catch((error: unknown) => {
        started.current.delete(id)
        toast.error(error instanceof Error ? error.message : 'App audio capture could not start')
        // Keep the mixer honest: nothing is actually being captured.
        updateSource(id, { status: 'disconnected', detail: error instanceof Error ? error.message : 'Capture failed' })
      })
    }
  }, [signature, sources, updateSource])

  useEffect(() => {
    const bridge = window.syrudasNative
    if (!bridge?.onAppAudioPcm) return
    const startedMap = started.current
    const offPcm = bridge.onAppAudioPcm((packet) => {
      if (!startedMap.has(packet.id)) return
      pushAppAudioPcm(packet.id, packet.data)
    })
    const offStatus = bridge.onAppAudioStatus?.((status) => {
      if (!startedMap.has(status.id)) return
      if (status.state === 'error') {
        toast.error(status.message ?? 'App audio capture failed')
        updateSource(status.id, { status: 'disconnected', detail: status.message ?? 'Capture failed' })
      } else if (status.state === 'ended') {
        updateSource(status.id, { status: 'disconnected', detail: 'The app closed — reconnect to resume its audio' })
      }
    })
    return () => {
      offPcm(); offStatus?.()
      for (const id of startedMap.keys()) void bridge.stopAppAudio(id)
      for (const id of startedMap.keys()) destroyAppAudioStream(id)
      startedMap.clear()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

export { ensureAppAudioStream }
