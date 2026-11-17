import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { ChatMessage, PlatformConnection } from '../types/platform'

const idleTwitch: PlatformConnection = { platform: 'twitch', state: 'idle', channel: '', detail: 'Not connected', readOnly: true }
const idleYoutube: PlatformConnection = { platform: 'youtube', state: 'idle', channel: '', detail: 'Not connected', readOnly: true }
const idleAlerts = { platform: 'twitch-eventsub', state: 'idle', detail: 'Not connected' }
const ALERT_DWELL_MS = 6000

export function usePlatforms() {
  const [statuses, setStatuses] = useState<Record<'twitch' | 'youtube', PlatformConnection>>({ twitch: idleTwitch, youtube: idleYoutube })
  const [alertStatus, setAlertStatus] = useState<{ platform: string; state: string; detail?: string }>(idleAlerts)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [alerts, setAlerts] = useState<ChatMessage[]>([])
  // Alert queue: each alert owns the canvas widget for ALERT_DWELL_MS instead
  // of being overwritten by the next one. `displayedAlerts` is what the
  // canvas alert layer consumes (at most one fresh item at a time).
  const [displayedAlerts, setDisplayedAlerts] = useState<ChatMessage[]>([])
  const alertQueue = useRef<ChatMessage[]>([])
  const alertTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [channel, setChannel] = useState(() => localStorage.getItem('emit-twitch-channel') ?? '')
  const [login, setLogin] = useState('')
  const [token, setToken] = useState('')
  const [ytToken, setYtToken] = useState('')
  const [ytVideoId, setYtVideoId] = useState(() => localStorage.getItem('emit-youtube-video') ?? '')
  const [clientId, setClientId] = useState('')
  const [broadcasterId, setBroadcasterId] = useState('')
  const [title, setTitle] = useState('')
  const [gameId, setGameId] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [ytConnecting, setYtConnecting] = useState(false)
  const [updating, setUpdating] = useState(false)

  const status = statuses.twitch
  const ytStatus = statuses.youtube

  useEffect(() => {
    if (!window.syrudasNative) return
    const offStatus = window.syrudasNative.onPlatformStatus((update) => {
      setStatuses((current) => ({ ...current, [update.platform === 'youtube' ? 'youtube' : 'twitch']: update }))
    })
    const offMessage = window.syrudasNative.onChatMessage((message) => setMessages((current) => [...current.slice(-99), message]))
    const playNext = () => {
      const next = alertQueue.current.shift()
      if (!next) { alertTimer.current = null; setDisplayedAlerts([]); return }
      setDisplayedAlerts([{ ...next, timestamp: Date.now() }])
      alertTimer.current = setTimeout(playNext, ALERT_DWELL_MS)
    }
    const offAlert = window.syrudasNative.onChatAlert((message) => {
      setAlerts((current) => [message, ...current].slice(0, 20))
      alertQueue.current.push(message)
      if (!alertTimer.current) playNext()
    })
    const offAlertStatus = window.syrudasNative.onAlertStatus?.((status) => setAlertStatus(status))
    return () => {
      offStatus(); offMessage(); offAlert(); offAlertStatus?.()
      if (alertTimer.current) clearTimeout(alertTimer.current)
      alertTimer.current = null
    }
  }, [])

  const connect = useCallback(async () => {
    if (!window.syrudasNative) { toast.error('Open the Windows app to connect Twitch chat'); return }
    setConnecting(true)
    const result = await window.syrudasNative.connectTwitch({ channel, login, token })
    setConnecting(false)
    if (!result.ok) { toast.error(result.error); return }
    localStorage.setItem('emit-twitch-channel', channel.trim().replace(/^#/, ''))
    toast.info('Authenticating read-only Twitch chat')
  }, [channel, login, token])

  const disconnect = useCallback(async () => {
    await window.syrudasNative?.disconnectTwitch()
    setStatuses((current) => ({ ...current, twitch: { ...current.twitch, state: 'disconnected', detail: 'Disconnected by user' } }))
    setToken('')
  }, [])

  const connectYoutube = useCallback(async () => {
    if (!window.syrudasNative) { toast.error('Open the Windows app to connect YouTube chat'); return }
    setYtConnecting(true)
    const result = await window.syrudasNative.connectYoutube({ token: ytToken, videoId: ytVideoId })
    setYtConnecting(false)
    if (!result.ok) { toast.error(result.error, { duration: 8000 }); return }
    localStorage.setItem('emit-youtube-video', ytVideoId.trim())
    toast.info('Connecting read-only YouTube chat')
  }, [ytToken, ytVideoId])

  const disconnectYoutube = useCallback(async () => {
    await window.syrudasNative?.disconnectYoutube()
    setStatuses((current) => ({ ...current, youtube: { ...current.youtube, state: 'disconnected', detail: 'Disconnected by user' } }))
    setYtToken('')
  }, [])

  const updateChannel = useCallback(async () => {
    if (!window.syrudasNative) return
    setUpdating(true)
    const result = await window.syrudasNative.updateTwitchChannel({ token, clientId, broadcasterId, title, gameId })
    setUpdating(false)
    if (!result.ok) { toast.error(result.error, { duration: 8000 }); return }
    toast.success(result.message ?? 'Twitch confirmed the update')
  }, [token, clientId, broadcasterId, title, gameId])

  const connectAlerts = useCallback(async () => {
    if (!window.syrudasNative) { toast.error('Open the Windows app to enable follower alerts'); return }
    const result = await window.syrudasNative.connectTwitchAlerts({ token, clientId, broadcasterId })
    if (!result.ok) { toast.error(result.error, { duration: 8000 }); return }
    toast.info('Enabling Twitch follower alerts')
  }, [token, clientId, broadcasterId])

  const disconnectAlerts = useCallback(async () => {
    await window.syrudasNative?.disconnectTwitchAlerts()
    setAlertStatus({ ...idleAlerts, state: 'disconnected', detail: 'Disconnected by user' })
  }, [])

  return {
    status, ytStatus, statuses, alertStatus, messages, alerts, displayedAlerts, channel, setChannel, login, setLogin, token, setToken,
    ytToken, setYtToken, ytVideoId, setYtVideoId,
    clientId, setClientId, broadcasterId, setBroadcasterId, title, setTitle, gameId, setGameId,
    connecting, ytConnecting, updating,
    connect, disconnect, connectYoutube, disconnectYoutube, connectAlerts, disconnectAlerts, updateChannel, clearChat: () => setMessages([]),
  }
}
