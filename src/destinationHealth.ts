import type { DestinationHealth } from './types/native'

export function destinationHealthLabel(health: DestinationHealth, now = Date.now()) {
  if (health.state === 'live') return `Live${health.bitrate ? ` · ${health.bitrate}` : ''}`
  if (health.state === 'connecting') return 'Connecting…'
  if (health.state === 'reconnecting') {
    if (health.nextRetryAt) {
      const seconds = Math.max(0, Math.ceil((health.nextRetryAt - now) / 1000))
      return `Retry ${health.attempt + 1} in ${seconds}s`
    }
    return `Reconnecting · attempt ${health.attempt}`
  }
  if (health.state === 'offline') return 'Offline · automatic reconnect disabled'
  if (health.state === 'stopping') return 'Disconnecting…'
  if (health.state === 'stopped') return 'Stopped'
  return 'Waiting to connect'
}
