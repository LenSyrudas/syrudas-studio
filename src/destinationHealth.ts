import type { DestinationHealth } from './types/native'

/** FFmpeg -progress bitrates look like "6281.4kbits/s" or "N/A" — normalize to Mbps. */
export function formatBitrate(raw: string | undefined): string {
  const match = /^([\d.]+)\s*([kmg])?bits\//i.exec(String(raw ?? '').trim())
  if (!match) return ''
  const value = Number(match[1])
  if (!Number.isFinite(value) || value <= 0) return ''
  const unit = (match[2] ?? '').toLowerCase()
  const mbps = unit === 'k' ? value / 1000 : unit === 'g' ? value * 1000 : value / 1_000_000
  return `${mbps.toFixed(1)} Mbps`
}

export function destinationHealthLabel(health: DestinationHealth, now = Date.now()) {
  if (health.state === 'live') {
    const bitrate = formatBitrate(health.bitrate)
    return `Live${bitrate ? ` · ${bitrate}` : ''}`
  }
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