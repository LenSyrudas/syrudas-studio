export interface ChatMessage {
  id: string
  platform: 'twitch' | 'youtube'
  author: string
  text: string
  color: string
  timestamp: number
  kind: 'message' | 'cheer' | 'subscription' | 'raid' | 'follow'
  amount?: number
}

export interface PlatformConnection {
  platform: 'twitch' | 'youtube'
  state: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error'
  channel: string
  detail: string
  readOnly: boolean
}
