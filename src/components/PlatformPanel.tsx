import { Bell, Check, CircleAlert, MessageSquareText, Radio, Send, ShieldCheck, Trash2 } from 'lucide-react'
import type { usePlatforms } from '../hooks/usePlatforms'
import { connectionStateLabels, labelFor } from '../lib/statusLabels'

type PlatformController = ReturnType<typeof usePlatforms>

export function PlatformPanel({ controller, nativeAvailable }: { controller: PlatformController; nativeAvailable: boolean }) {
  const connected = controller.status.state === 'connected'
  const ytConnected = controller.ytStatus.state === 'connected'
  return <>
    <section className="property-section platform-connection">
      <div className="panel-label"><span><MessageSquareText size={12} /> TWITCH CHAT</span><span className={connected ? 'diagnostic-ok' : controller.status.state === 'error' ? 'diagnostic-warn' : ''}>{labelFor(connectionStateLabels, controller.status.state)}</span></div>
      <p className="setting-note">Authenticated, read-only IRC. Messages and subscription, cheer, and raid events can appear in the program canvas.</p>
      <div className="platform-form">
        <label>Channel<input value={controller.channel} onChange={(event) => controller.setChannel(event.target.value)} placeholder="channel_name" autoComplete="off" /></label>
        <label>Your Twitch login<input value={controller.login} onChange={(event) => controller.setLogin(event.target.value)} placeholder="login_name" autoComplete="off" /></label>
        <label>User access token · chat:read<input type="password" value={controller.token} onChange={(event) => controller.setToken(event.target.value)} placeholder="Session only — not saved" autoComplete="off" /></label>
      </div>
      <button className="output-preflight" disabled={!nativeAvailable || controller.connecting} onClick={connected ? () => void controller.disconnect() : () => void controller.connect()}><Radio size={14} />{controller.connecting ? 'Connecting…' : connected ? 'Disconnect chat' : 'Connect read-only chat'}</button>
      <small className={`connection-detail ${controller.status.state}`}><ShieldCheck size={12} />{controller.status.detail}</small>
    </section>
    <section className="property-section platform-connection">
      <div className="panel-label"><span><MessageSquareText size={12} /> YOUTUBE CHAT</span><span className={ytConnected ? 'diagnostic-ok' : controller.ytStatus.state === 'error' ? 'diagnostic-warn' : ''}>{labelFor(connectionStateLabels, controller.ytStatus.state)}</span></div>
      <p className="setting-note">Authenticated, read-only polling of the YouTube Data API. Super Chat, Super Sticker, and membership events appear alongside messages.</p>
      <div className="platform-form">
        <label>OAuth access token · youtube.readonly<input type="password" value={controller.ytToken} onChange={(event) => controller.setYtToken(event.target.value)} placeholder="Session only — not saved" autoComplete="off" /></label>
        <label>Video ID <span className="label-hint">optional</span><input value={controller.ytVideoId} onChange={(event) => controller.setYtVideoId(event.target.value)} placeholder="Empty = your active broadcast" autoComplete="off" /></label>
      </div>
      <button className="output-preflight" disabled={!nativeAvailable || controller.ytConnecting} onClick={ytConnected ? () => void controller.disconnectYoutube() : () => void controller.connectYoutube()}><Radio size={14} />{controller.ytConnecting ? 'Connecting…' : ytConnected ? 'Disconnect chat' : 'Connect read-only chat'}</button>
      <small className={`connection-detail ${controller.ytStatus.state}`}><ShieldCheck size={12} />{controller.ytStatus.detail}</small>
    </section>
    <section className="property-section unified-chat">
      <div className="panel-label"><span>LIVE MESSAGES · {controller.messages.length}</span><button className="text-action" onClick={controller.clearChat}><Trash2 size={12} /> Clear</button></div>
      <div className="chat-message-list" aria-live="polite">
        {controller.messages.length ? [...controller.messages].reverse().map((message) => <div key={message.id} className={message.kind !== 'message' ? 'chat-event' : ''}><p><span className="chat-author"><span className={`chat-platform ${message.platform}`}>{message.platform === 'youtube' ? 'YT' : 'TW'}</span><b style={{ color: message.color }}>{message.author}</b></span>{message.amount ? <span>{message.amount}{message.kind === 'cheer' && message.platform === 'twitch' ? ' bits' : ''}</span> : null}</p><span>{message.text}</span></div>) : <p className="chat-empty">Real messages will appear here after Twitch or YouTube authenticates. No demo messages are injected.</p>}
      </div>
    </section>
    <section className="property-section alert-list">
      <div className="panel-label"><span><Bell size={12} /> ALERT EVENTS</span><span className={controller.alertStatus.state === 'connected' ? 'diagnostic-ok' : controller.alertStatus.state === 'error' ? 'diagnostic-warn' : ''}>{controller.alertStatus.state === 'idle' ? '' : labelFor(connectionStateLabels, controller.alertStatus.state)}</span></div>
      {controller.alerts.length ? controller.alerts.slice(0, 5).map((alert) => <div className="alert-row" key={alert.id}><Bell size={13} /><div><b>{alert.author}</b><span>{alert.text}</span></div></div>) : <p className="setting-note">No events received. Follower and donation alerts require their own authorized provider integrations; they are not simulated here.</p>}
    </section>
    <details className="property-section broadcaster-settings">
      <summary><Bell size={13} /> Twitch follower alerts</summary>
      <p className="setting-note">Real-time follows via Twitch EventSub (WebSocket — no public URL needed). Uses the Client ID and broadcaster ID below plus a token with the moderator:read:followers scope. Subs, cheers, and raids already arrive through chat; this adds follows.</p>
      <button className="secondary-action full-action" disabled={!nativeAvailable} onClick={controller.alertStatus.state === 'connected' || controller.alertStatus.state === 'connecting' ? () => void controller.disconnectAlerts() : () => void controller.connectAlerts()}>{controller.alertStatus.state === 'connected' ? 'Disable follower alerts' : controller.alertStatus.state === 'connecting' ? 'Connecting…' : 'Enable follower alerts'}</button>
      <small className={`connection-detail ${controller.alertStatus.state}`}><ShieldCheck size={12} />{controller.alertStatus.detail ?? 'Not connected'}</small>
    </details>
    <details className="property-section broadcaster-settings">
      <summary><Send size={13} /> Twitch title & category</summary>
      <p className="setting-note">Requires the same or another user token with the channel:manage:broadcast scope, your app Client ID, and the matching numeric broadcaster ID.</p>
      <div className="platform-form">
        <label>Client ID<input value={controller.clientId} onChange={(event) => controller.setClientId(event.target.value)} autoComplete="off" /></label>
        <label>Broadcaster ID<input value={controller.broadcasterId} onChange={(event) => controller.setBroadcasterId(event.target.value)} inputMode="numeric" /></label>
        <label>Stream title<input value={controller.title} maxLength={140} onChange={(event) => controller.setTitle(event.target.value)} /></label>
        <label>Game/category ID<input value={controller.gameId} onChange={(event) => controller.setGameId(event.target.value)} inputMode="numeric" /></label>
      </div>
      <button className="secondary-action full-action" disabled={controller.updating || !nativeAvailable} onClick={() => void controller.updateChannel()}>{controller.updating ? 'Waiting for Twitch…' : 'Update through Twitch API'}</button>
      <small className="connection-detail"><Check size={12} />Success is shown only for an HTTP 204 response from Twitch.</small>
    </details>
    <section className="property-section platform-coverage">
      <div><b>YouTube</b><span><Check size={12} /> Streaming and chat supported</span></div>
      <div><b>Twitch</b><span><Check size={12} /> Streaming, chat, and follower alerts supported</span></div>
      <div><b>Kick, TikTok, Facebook, and other RTMP services</b><span><CircleAlert size={12} /> Streaming supported — paste each platform's server URL and stream key</span></div>
      <p>Chat and channel management beyond YouTube and Twitch would need their own approved developer apps, so Syrudas does not simulate messages or publication states.</p>
    </section>
  </>
}
