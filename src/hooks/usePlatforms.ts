import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { ChatMessage, PlatformConnection } from '../types/platform'

const idle: PlatformConnection = { platform: 'twitch', state: 'idle', channel: '', detail: 'Not connected', readOnly: true }

export function usePlatforms() {
  const [status, setStatus] = useState<PlatformConnection>(idle)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [alerts, setAlerts] = useState<ChatMessage[]>([])
  const [channel, setChannel] = useState(() => localStorage.getItem('emit-twitch-channel') ?? '')
  const [login, setLogin] = useState('')
  const [token, setToken] = useState('')
  const [clientId, setClientId] = useState('')
  const [broadcasterId, setBroadcasterId] = useState('')
  const [title, setTitle] = useState('')
  const [gameId, setGameId] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [updating, setUpdating] = useState(false)

  useEffect(() => {
    if (!window.syrudasNative) return
    const offStatus = window.syrudasNative.onPlatformStatus(setStatus)
    const offMessage = window.syrudasNative.onChatMessage((message) => setMessages((current) => [...current.slice(-99), message]))
    const offAlert = window.syrudasNative.onChatAlert((message) => setAlerts((current) => [message, ...current].slice(0, 20)))
    return () => { offStatus(); offMessage(); offAlert() }
  }, [])

  const connect = useCallback(async () => {
    if (!window.syrudasNative) { toast.error('Open the Windows app to connect Twitch chat'); return }
    setConnecting(true)
    const result = await window.syrudasNative.connectTwitch({ channel, login, token })
    setConnecting(false)
    if (!result.ok) { toast.error(result.error); return }
    localStorage.setItem('emit-twitch-channel', channel.trim().replace(/^#/, ''))
    setMessages([])
    setAlerts([])
    toast.info('Authenticating read-only Twitch chat')
  }, [channel, login, token])

  const disconnect = useCallback(async () => {
    await window.syrudasNative?.disconnectTwitch()
    setStatus((current) => ({ ...current, state: 'disconnected', detail: 'Disconnected by user' }))
    setToken('')
  }, [])

  const updateChannel = useCallback(async () => {
    if (!window.syrudasNative) return
    setUpdating(true)
    const result = await window.syrudasNative.updateTwitchChannel({ token, clientId, broadcasterId, title, gameId })
    setUpdating(false)
    if (!result.ok) { toast.error(result.error, { duration: 8000 }); return }
    toast.success(result.message ?? 'Twitch confirmed the update')
  }, [token, clientId, broadcasterId, title, gameId])

  return {
    status, messages, alerts, channel, setChannel, login, setLogin, token, setToken, clientId, setClientId,
    broadcasterId, setBroadcasterId, title, setTitle, gameId, setGameId, connecting, updating,
    connect, disconnect, updateChannel, clearChat: () => setMessages([]),
  }
}
