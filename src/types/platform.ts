export interface ChatMessage {
  id: string
  platform: 'twitch'
  author: string
  text: string
  color: string
  timestamp: number
  kind: 'message' | 'cheer' | 'subscription' | 'raid'
  amount?: number
}

export interface PlatformConnection {
  platform: 'twitch'
  state: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error'
  channel: string
  detail: string
  readOnly: boolean
}
