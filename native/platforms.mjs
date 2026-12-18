import tls from 'node:tls'
import { randomUUID } from 'node:crypto'
import { errorDetail, fetchWithRetry } from './http.mjs'

const MAX_CHAT_LINE = 8192
const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3'
const YOUTUBE_COLOR = '#ff5d5d'
const MIN_POLL_MS = 1000
const MAX_POLL_MS = 30_000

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
        // Backoff resets only on real IRC registration — resetting on raw TCP
        // connect turns a server that accepts-then-closes into a 2s retry loop.
        if (event.type === '366' || event.type === 'join') {
          this.attempt = 0
          this.status('connected', `Reading #${this.channel} chat; sending and moderation are disabled`)
        }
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

/**
 * YouTube live chat reader. The Data API has no socket endpoint, so this
 * polls liveChatMessages.list at the server-provided interval. Read-only:
 * the API requires a separate scope (and quota) to post, so sending stays
 * disabled, matching the Twitch client.
 */
export class YouTubeChatClient {
  constructor({ onStatus, onMessage, onAlert }) {
    this.onStatus = onStatus
    this.onMessage = onMessage
    this.onAlert = onAlert
    this.active = false
    this.token = ''
    this.chatId = ''
    this.label = ''
    this.pageToken = ''
    this.timer = null
  }

  status(state, detail) {
    this.onStatus?.({ platform: 'youtube', state, channel: this.label, detail, readOnly: true })
  }

  async connect(config) {
    const token = String(config?.token ?? '').replace(/^Bearer\s+/i, '').trim()
    const videoId = String(config?.videoId ?? '').trim()
    if (!token) throw new Error('YouTube requires an OAuth access token with the youtube.readonly scope')
    if (videoId && !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) throw new Error('Enter a valid 11-character YouTube video ID, or leave it empty to use your active broadcast')
    this.disconnect()
    this.active = true
    this.token = token
    this.status('connecting', videoId ? 'Looking up the live chat for that video' : 'Looking for your active YouTube broadcast')
    try {
      const found = await this.resolveChat(videoId)
      this.chatId = found.chatId
      this.label = found.title
    } catch (error) {
      this.active = false
      this.status('error', error instanceof Error ? error.message : 'YouTube chat could not connect')
      throw error
    }
    this.status('connected', `Reading YouTube chat for "${this.label}"; sending is disabled`)
    void this.poll()
    return { ok: true }
  }

  async resolveChat(videoId) {
    if (videoId) {
      const data = await this.api(`videos?part=liveStreamingDetails,snippet&id=${videoId}`, 'Video lookup')
      const video = data?.items?.[0]
      const chatId = video?.liveStreamingDetails?.activeLiveChatId
      if (!chatId) throw new Error('That video has no active live chat — is it a live stream that is currently live?')
      return { chatId, title: String(video.snippet?.title ?? videoId).slice(0, 80) }
    }
    const data = await this.api('liveBroadcasts?part=snippet&broadcastStatus=active&mine=true&maxResults=1', 'Broadcast lookup')
    const broadcast = data?.items?.[0]
    const chatId = broadcast?.snippet?.liveChatId
    if (!chatId) throw new Error('No active YouTube broadcast found on this account — start streaming first, or enter a video ID')
    return { chatId, title: String(broadcast.snippet?.title ?? 'active broadcast').slice(0, 80) }
  }

  async api(pathAndQuery, label) {
    const response = await fetchWithRetry(`${YOUTUBE_API}/${pathAndQuery}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    }, { retries: 2, timeoutMs: 15_000, label })
    if (response.status === 401) throw new Error('YouTube rejected the token. Use a current OAuth access token with the youtube.readonly scope.')
    if (!response.ok) {
      const detail = await errorDetail(response)
      throw new Error(`${label} failed (${response.status})${detail ? `: ${detail}` : ''}`)
    }
    return response.json()
  }

  async poll() {
    while (this.active) {
      try {
        const query = `liveChatMessages?liveChatId=${encodeURIComponent(this.chatId)}&part=snippet,authorDetails&maxResults=200${this.pageToken ? `&pageToken=${encodeURIComponent(this.pageToken)}` : ''}`
        const data = await this.api(query, 'Chat poll')
        this.pageToken = String(data?.nextPageToken ?? '')
        for (const item of data?.items ?? []) this.handleItem(item)
        const interval = Number(data?.pollingIntervalMillis) || 5000
        await this.sleep(Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, interval)))
      } catch (error) {
        if (!this.active) return
        const message = error instanceof Error ? error.message : 'poll failed'
        if (/rejected the token|invalid credentials/i.test(message)) {
          this.active = false
          this.status('error', message)
          return
        }
        if (/liveChatEnded|liveChatClosed|live chat (has )?(ended|closed)/i.test(message)) {
          this.active = false
          this.status('disconnected', 'The YouTube live chat has ended')
          return
        }
        if (/quota/i.test(message)) {
          this.active = false
          this.status('error', 'YouTube API quota exceeded for today. Chat polling uses ~1 unit per poll; try again after the daily reset.')
          return
        }
        // Transient failure: keep polling with backoff.
        this.status('reconnecting', `Chat poll failed (${message.slice(0, 120)}); retrying`)
        await this.sleep(MAX_POLL_MS)
      }
    }
  }

  handleItem(item) {
    const snippet = item?.snippet ?? {}
    const author = item?.authorDetails ?? {}
    const name = String(author.displayName ?? 'Viewer').slice(0, 80)
    const timestamp = Date.parse(snippet.publishedAt ?? '') || Date.now()
    const base = { id: String(item.id ?? randomUUID()), platform: 'youtube', author: name, color: YOUTUBE_COLOR, timestamp }
    const type = String(snippet.type ?? '')
    if (type === 'textMessageEvent') {
      const text = String(snippet.textMessageDetails?.messageText ?? snippet.displayMessage ?? '').slice(0, 500)
      if (text) this.onMessage?.({ ...base, text, kind: 'message' })
      return
    }
    if (type === 'superChatEvent' || type === 'superStickerEvent') {
      const details = snippet.superChatDetails ?? snippet.superStickerDetails ?? {}
      const amount = Math.round(Number(details.amountMicros ?? 0) / 1e6) || undefined
      const display = String(details.amountDisplayString ?? '').trim()
      const text = String(snippet.displayMessage ?? '').slice(0, 500) || (display ? `Sent ${display}` : 'Sent a Super Chat')
      const message = { ...base, text, kind: 'cheer', amount }
      this.onMessage?.(message)
      this.onAlert?.({ ...message, text: display ? `Super Chat ${display}${text && text !== `Sent ${display}` ? `: ${text}` : ''}` : text })
      return
    }
    if (type === 'newSponsorEvent' || type === 'membershipGiftingEvent' || type === 'giftMembershipReceivedEvent') {
      const text = String(snippet.displayMessage ?? 'New channel member').slice(0, 500)
      const message = { ...base, text, kind: 'subscription' }
      this.onMessage?.(message)
      this.onAlert?.(message)
    }
  }

  sleep(ms) {
    return new Promise((resolve) => {
      // Stored so disconnect() can settle the suspended poll(): clearing the
      // timer alone leaves the coroutine awaiting forever (one leaked
      // closure per connect/disconnect cycle).
      this.wake = resolve
      this.timer = setTimeout(() => { this.wake = null; resolve() }, ms)
      this.timer.unref?.()
    })
  }

  disconnect() {
    this.active = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const wake = this.wake
    this.wake = null
    wake?.()
    this.token = ''
    this.chatId = ''
    this.pageToken = ''
    if (this.label) this.status('disconnected', 'YouTube chat disconnected')
    this.label = ''
  }
}

/**
 * Twitch EventSub client over the WebSocket transport — no public callback
 * URL needed, so it works from a desktop app. Subscribes to channel.follow
 * (v2, scope moderator:read:followers); subs/cheers/raids already arrive via
 * IRC chat, so they are intentionally not duplicated here.
 */
export class TwitchEventSubClient {
  constructor({ onStatus, onAlert }) {
    this.onStatus = onStatus
    this.onAlert = onAlert
    this.socket = null
    this.active = false
    this.sessionId = ''
    this.keepaliveTimer = null
    this.keepaliveSeconds = 10
    this.retry = null
    this.attempt = 0
    this.config = null
  }

  status(state, detail) {
    this.onStatus?.({ platform: 'twitch-eventsub', state, detail })
  }

  async connect(config) {
    const token = String(config?.token ?? '').replace(/^oauth:|^Bearer\s+/i, '').trim()
    const clientId = String(config?.clientId ?? '').trim()
    const broadcasterId = String(config?.broadcasterId ?? '').trim()
    if (!token || !clientId || !/^\d+$/.test(broadcasterId)) {
      throw new Error('Follower alerts need a user token (moderator:read:followers), your app Client ID, and your numeric broadcaster ID')
    }
    this.disconnect()
    this.active = true
    this.config = { token, clientId, broadcasterId }
    this.attempt = 0
    this.open('wss://eventsub.wss.twitch.tv/ws')
    return { ok: true }
  }

  open(url) {
    if (!this.active) return
    this.status(this.attempt ? 'reconnecting' : 'connecting', 'Opening the Twitch EventSub WebSocket')
    const socket = new WebSocket(url)
    this.socket = socket
    socket.onmessage = (event) => this.handleMessage(event.data)
    socket.onerror = () => this.status('error', 'EventSub socket error')
    socket.onclose = () => {
      if (this.socket === socket) this.socket = null
      this.clearKeepalive()
      if (!this.active) return
      this.attempt += 1
      const delay = Math.min(30_000, 2000 * (2 ** Math.min(4, this.attempt - 1)))
      this.status('reconnecting', `EventSub disconnected; retrying in ${Math.round(delay / 1000)} seconds`)
      this.retry = setTimeout(() => this.open('wss://eventsub.wss.twitch.tv/ws'), delay)
      this.retry.unref?.()
    }
  }

  async handleMessage(raw) {
    let frame
    try { frame = JSON.parse(String(raw)) } catch { return }
    this.handleFrame(frame)
  }

  // Split from handleMessage for testability.
  handleFrame(frame) {
    const metadata = frame?.metadata ?? {}
    const payload = frame?.payload ?? {}
    this.armKeepalive()
    if (metadata.message_type === 'session_welcome') {
      this.sessionId = String(payload.session?.id ?? '')
      this.keepaliveSeconds = Number(payload.session?.keepalive_timeout_seconds) || 10
      this.attempt = 0
      void this.subscribeFollows()
      return
    }
    if (metadata.message_type === 'session_reconnect') {
      const url = payload.session?.reconnect_url
      this.clearKeepalive()
      if (this.socket) { this.socket.onclose = null; this.socket.close() }
      if (url) this.open(String(url)) // subscriptions migrate; no re-subscribe
      return
    }
    if (metadata.message_type === 'revocation') {
      this.status('error', 'Twitch revoked the alert subscription — reconnect with a token that has moderator:read:followers')
      this.disconnect({ silent: true })
      return
    }
    if (metadata.message_type === 'notification' && payload.subscription?.type === 'channel.follow') {
      const name = String(payload.event?.user_name ?? 'Someone').slice(0, 80)
      this.onAlert?.({
        id: String(metadata.message_id ?? randomUUID()),
        platform: 'twitch',
        author: name,
        text: `${name} just followed`,
        color: '#8be876',
        timestamp: Date.parse(metadata.message_timestamp ?? '') || Date.now(),
        kind: 'follow',
      })
    }
  }

  async subscribeFollows() {
    if (!this.sessionId || !this.config) return
    try {
      const response = await fetchWithRetry('https://api.twitch.tv/helix/eventsub/subscriptions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.token}`,
          'Client-Id': this.config.clientId,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'channel.follow',
          version: '2',
          condition: { broadcaster_user_id: this.config.broadcasterId, moderator_user_id: this.config.broadcasterId },
          transport: { method: 'websocket', session_id: this.sessionId },
        }),
      }, { retries: 2, timeoutMs: 15_000, label: 'EventSub subscribe' })
      if (response.status === 202) {
        this.status('connected', 'Follower alerts live — new follows appear on the alert widget')
        return
      }
      const detail = await errorDetail(response)
      const hint = response.status === 401 || response.status === 403
        ? 'The token needs the moderator:read:followers scope and must belong to the broadcaster'
        : `HTTP ${response.status}`
      this.status('error', `Twitch rejected the alert subscription: ${detail || hint}`)
    } catch (error) {
      this.status('error', error instanceof Error ? error.message : 'EventSub subscription failed')
    }
  }

  armKeepalive() {
    this.clearKeepalive()
    this.keepaliveTimer = setTimeout(() => {
      // Twitch went silent: reconnect from scratch.
      if (this.socket) { this.socket.onclose = null; this.socket.close() }
      this.sessionId = ''
      if (this.active) this.open('wss://eventsub.wss.twitch.tv/ws')
    }, (this.keepaliveSeconds + 10) * 1000)
    this.keepaliveTimer.unref?.()
  }

  clearKeepalive() {
    if (this.keepaliveTimer) clearTimeout(this.keepaliveTimer)
    this.keepaliveTimer = null
  }

  disconnect({ silent = false } = {}) {
    this.active = false
    this.clearKeepalive()
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    const socket = this.socket
    this.socket = null
    if (socket) { socket.onclose = null; socket.close() }
    this.sessionId = ''
    if (!silent) this.status('disconnected', 'Follower alerts off')
  }
}
