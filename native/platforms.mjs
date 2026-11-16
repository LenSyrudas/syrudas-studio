import tls from 'node:tls'
import { randomUUID } from 'node:crypto'
import { errorDetail, fetchWithRetry } from './http.mjs'

const MAX_CHAT_LINE = 8192

function decodeTag(value = '') {
  return value.replace(/\\s/g, ' ').replace(/\\:/g, ';').replace(/\\r/g, '\r').replace(/\\n/g, '\n').replace(/\\\\/g, '\\')
}

export function parseTwitchLine(line) {
  if (!line || line.length > MAX_CHAT_LINE) return null
  let rest = line
  const tags = {}
  if (rest.startsWith('@')) {
    const end = rest.indexOf(' ')
    if (end < 0) return null
    for (const pair of rest.slice(1, end).split(';')) {
      const separator = pair.indexOf('=')
      if (separator > 0) tags[pair.slice(0, separator)] = decodeTag(pair.slice(separator + 1))
    }
    rest = rest.slice(end + 1)
  }
  if (rest.startsWith(':')) rest = rest.slice(rest.indexOf(' ') + 1)
  const [command, ...params] = rest.split(' ')
  if (command === 'PING') return { type: 'ping', value: params.join(' ').replace(/^:/, '') }
  const textStart = params.findIndex((value) => value.startsWith(':'))
  const text = textStart >= 0 ? params.slice(textStart).join(' ').slice(1) : ''
  const author = tags['display-name'] || tags.login || 'Viewer'
  if (command === 'PRIVMSG') {
    const bits = Number(tags.bits) || 0
    return { type: 'message', message: { id: tags.id || randomUUID(), platform: 'twitch', author, text, color: /^#[0-9a-f]{6}$/i.test(tags.color) ? tags.color : '#b69aff', timestamp: Number(tags['tmi-sent-ts']) || Date.now(), kind: bits ? 'cheer' : 'message', amount: bits || undefined } }
  }
  if (command === 'USERNOTICE') {
    const kind = tags['msg-id'] === 'raid' ? 'raid' : 'subscription'
    const amount = Number(tags['msg-param-viewer-count'] || tags['msg-param-months']) || undefined
    return { type: 'alert', message: { id: tags.id || randomUUID(), platform: 'twitch', author, text: tags['system-msg'] || text || (kind === 'raid' ? 'Raid received' : 'Subscription received'), color: '#d9ff63', timestamp: Number(tags['tmi-sent-ts']) || Date.now(), kind, amount } }
  }
  return { type: command.toLowerCase(), tags, text }
}

export class TwitchChatClient {
  constructor({ onStatus, onMessage, onAlert }) {
    this.onStatus = onStatus
    this.onMessage = onMessage
    this.onAlert = onAlert
    this.socket = null
    this.channel = ''
    this.active = false
    this.buffer = ''
    this.retry = null
    this.attempt = 0
  }

  status(state, detail) {
    this.onStatus?.({ platform: 'twitch', state, channel: this.channel, detail, readOnly: true })
  }

  connect(config) {
    const normalized = String(config?.channel ?? '').trim().toLowerCase().replace(/^#/, '')
    const login = String(config?.login ?? '').trim().toLowerCase()
    const token = String(config?.token ?? '').replace(/^oauth:/i, '').trim()
    if (!/^[a-z0-9_]{3,25}$/.test(normalized)) throw new Error('Enter a valid Twitch channel name')
    if (!/^[a-z0-9_]{3,25}$/.test(login) || !token) throw new Error('Twitch requires your login and a user access token with chat:read scope')
    this.disconnect()
    this.active = true
    this.channel = normalized
    this.login = login
    this.token = token
    this.attempt = 0
    this.open()
    return { ok: true }
  }

  open() {
    if (!this.active) return
    this.status(this.attempt ? 'reconnecting' : 'connecting', 'Opening an authenticated read-only Twitch IRC connection')
    const socket = tls.connect({ host: 'irc.chat.twitch.tv', port: 6697, servername: 'irc.chat.twitch.tv', rejectUnauthorized: true })
    this.socket = socket
    socket.setTimeout(15_000)
    socket.on('connect', () => {
      this.attempt = 0
      socket.write('CAP REQ :twitch.tv/tags twitch.tv/commands\r\n')
      socket.write(`PASS oauth:${this.token}\r\n`)
      socket.write(`NICK ${this.login}\r\n`)
      socket.write(`JOIN #${this.channel}\r\n`)
    })
    socket.on('data', (data) => {
      this.buffer = (this.buffer + data.toString('utf8')).slice(-MAX_CHAT_LINE * 2)
      const lines = this.buffer.split(/\r?\n/)
      this.buffer = lines.pop() ?? ''
      for (const line of lines) {
        const event = parseTwitchLine(line)
        if (!event) continue
        if (event.type === 'ping') socket.write(`PONG :${event.value}\r\n`)
        if (event.type === 'message') this.onMessage?.(event.message)
        if (event.type === 'alert') { this.onMessage?.(event.message); this.onAlert?.(event.message) }
        if (event.type === '366' || event.type === 'join') this.status('connected', `Reading #${this.channel} chat; sending and moderation are disabled`)
        if (event.type === 'notice' && /login authentication failed/i.test(event.text)) {
          this.active = false
          this.status('error', 'Twitch rejected the login. Use a user access token with chat:read scope for this account.')
          socket.destroy()
        }
      }
    })
    socket.on('timeout', () => socket.destroy(new Error('Twitch IRC timed out')))
    socket.on('error', (error) => this.status('error', error.message))
    socket.on('close', () => {
      if (this.socket === socket) this.socket = null
      if (!this.active) return
      this.attempt += 1
      const delay = Math.min(30_000, 2000 * (2 ** Math.min(4, this.attempt - 1)))
      this.status('reconnecting', `Chat disconnected; retrying in ${Math.round(delay / 1000)} seconds`)
      this.retry = setTimeout(() => this.open(), delay)
      this.retry.unref?.()
    })
  }

  disconnect() {
    this.active = false
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    const socket = this.socket
    this.socket = null
    if (socket) { socket.removeAllListeners('close'); socket.destroy() }
    this.token = ''
    this.login = ''
    if (this.channel) this.status('disconnected', 'Twitch chat disconnected')
  }
}

export async function updateTwitchChannel(config) {
  const token = String(config?.token ?? '').replace(/^Bearer\s+/i, '').trim()
  const clientId = String(config?.clientId ?? '').trim()
  const broadcasterId = String(config?.broadcasterId ?? '').trim()
  const title = String(config?.title ?? '').trim()
  const gameId = String(config?.gameId ?? '').trim()
  if (!token || !clientId || !/^\d+$/.test(broadcasterId)) throw new Error('A user access token, Client ID, and numeric broadcaster ID are required')
  if (!title && !gameId) throw new Error('Enter a stream title or Twitch game ID')
  if (title.length > 140 || (gameId && !/^\d+$/.test(gameId))) throw new Error('The title or game ID is invalid')
  const body = { ...(title ? { title } : {}), ...(gameId ? { game_id: gameId } : {}) }
  const response = await fetchWithRetry(`https://api.twitch.tv/helix/channels?broadcaster_id=${encodeURIComponent(broadcasterId)}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Client-Id': clientId, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, { retries: 2, timeoutMs: 15_000, label: 'Twitch channel update' })
  if (response.status !== 204) {
    const detail = await errorDetail(response)
    throw new Error(`Twitch rejected the update (${response.status})${detail ? `: ${detail}` : ''}`)
  }
  return { ok: true, message: 'Twitch confirmed the channel update' }
}
