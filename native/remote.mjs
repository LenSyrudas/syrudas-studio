import http from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Authenticated loopback remote-control API, v2.
 *
 * Designed against the recurring complaints about the OBS WebSocket and
 * Streamlabs APIs:
 *
 * - Stable machine-readable error codes on EVERY failure (including 409
 *   conflicts from the studio), never just a prose string.
 * - RateLimit-Limit / RateLimit-Remaining / RateLimit-Reset headers on every
 *   authenticated response, plus Retry-After on 429 — no opaque throttling.
 * - A self-describing discovery document at GET /api/v1: endpoints, commands,
 *   event types, and version — no external docs required.
 * - requestId echo for command and batch correlation.
 * - State-complete responses: mutations return the resulting state so clients
 *   do not have to re-fetch or race events.
 * - Server-Sent Events with per-connection ?events= filtering (no firehose),
 *   a retry directive, heartbeats, and opt-in periodic ?stats=N pushes so
 *   clients never need to poll.
 * - An unauthenticated GET /api/v1/ping for reachability probes (no data).
 * - Idempotency through coded conflicts: already_running / not_running etc.
 *
 * The server only ever binds to 127.0.0.1, requires a bearer token that rotates
 * on every start, and never exposes stream keys.
 */

const API_VERSION = 2
const MAX_BODY = 32 * 1024
const RATE_LIMIT = 120 // requests per window per client
const RATE_WINDOW_MS = 60_000
const SSE_HEARTBEAT_MS = 10_000

const COMMANDS = new Set([
  'status.get', 'stats.get', 'scene.list', 'scene.select', 'transition.take',
  'record.start', 'record.stop', 'stream.start', 'stream.stop',
  'audio.get', 'audio.mute', 'audio.volume', 'audio.buses', 'layer.visibility',
])

const EVENT_TYPES = [
  'stream.started', 'stream.stopped', 'record.started', 'record.stopped',
  'scene.changed', 'destination.offline', 'destination.recovered', 'stats',
]

const ENDPOINTS = [
  { method: 'GET', path: '/api/v1', description: 'This discovery document' },
  { method: 'GET', path: '/api/v1/ping', description: 'Unauthenticated reachability probe' },
  { method: 'GET', path: '/api/v1/status', description: 'Studio status and scene list' },
  { method: 'GET', path: '/api/v1/stats', description: 'Encoder, transport, and recording metrics' },
  { method: 'GET', path: '/api/v1/scenes', description: 'Scenes on both canvas tracks' },
  { method: 'POST', path: '/api/v1/scenes/select', description: 'Select a scene; returns the full resulting scene list' },
  { method: 'GET', path: '/api/v1/audio', description: 'Audio sources with volume and mute state' },
  { method: 'POST', path: '/api/v1/audio/mute', description: 'Toggle or set mute; returns the resulting state' },
  { method: 'POST', path: '/api/v1/audio/volume', description: 'Set source volume 0-100; returns the resulting state' },
  { method: 'POST', path: '/api/v1/audio/buses', description: 'Assign a source to the main/vertical mix buses; returns the resulting state' },
  { method: 'POST', path: '/api/v1/stream/start', description: 'Go live; 409 already_running when live' },
  { method: 'POST', path: '/api/v1/stream/stop', description: 'Stop streaming; 409 not_running when idle' },
  { method: 'POST', path: '/api/v1/record/start', description: 'Start recording; 409 already_running when recording' },
  { method: 'POST', path: '/api/v1/record/stop', description: 'Stop and finalize the recording' },
  { method: 'POST', path: '/api/v1/transition/take', description: 'Take the studio-mode transition' },
  { method: 'POST', path: '/api/v1/layers/visibility', description: 'Show or hide a layer; returns the resulting state' },
  { method: 'POST', path: '/api/v1/batch', description: 'Up to 32 commands in order; per-command results with codes; stopOnError option' },
  { method: 'POST', path: '/api/v1/command', description: 'Legacy single-command channel' },
  { method: 'GET', path: '/api/v1/events', description: 'SSE event stream; ?events= filters types, ?stats=N adds periodic stats (1-10s)' },
]

/**
 * Built-in web remote. Zero-setup control surface: open the connect link from
 * the app (…/#token=…) and the page connects itself, keeps state live over SSE
 * (no polling), and works on phone-sized screens. Vanilla JS, no network calls
 * anywhere except this loopback server. NOTE: this string is inside a template
 * literal — client code must not contain backticks or ${ } sequences.
 */
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Syrudas Remote</title><style>
*{box-sizing:border-box}[hidden]{display:none!important}
body{background:#0d110f;color:#edf3e8;font:16px/1.45 system-ui,sans-serif;margin:0 auto;max-width:640px;padding:16px}
header{display:flex;align-items:center;gap:10px;margin-bottom:18px}
.logo{font-weight:800;letter-spacing:.08em}.logo b{color:#d9ff63}
.dot{width:10px;height:10px;border-radius:50%;background:#5a6b4f}.dot.on{background:#7ee787;box-shadow:0 0 8px #7ee787}
header button{margin-left:auto;padding:6px 12px;font-size:13px}
button{font:inherit;padding:12px 16px;border-radius:10px;border:1px solid #465437;background:#192119;color:#edf3e8;cursor:pointer}
button:hover{border-color:#d9ff63}button:active{transform:scale(.97)}
input{font:inherit;padding:12px;border-radius:10px;border:1px solid #465437;background:#192119;color:#edf3e8;width:100%}
#connect{display:grid;gap:12px;margin-top:8vh}#connect p{margin:0}#connect small{color:#8ba07a}
.badges{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px}
.badge{font-size:11px;font-weight:800;padding:3px 8px;border-radius:6px;background:#d9ff63;color:#111}
.badge.rec{background:#ff6b6b;color:#fff}
.stats{color:#8ba07a;font-size:13px;min-height:20px;margin-bottom:14px}
.transport{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.big{padding:16px 6px;font-weight:700}
h2{font-size:11px;text-transform:uppercase;letter-spacing:.14em;color:#8ba07a;margin:20px 0 8px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px}
.scene.active{background:#d9ff63;color:#111;font-weight:700;border-color:#d9ff63}
.audio-row{display:grid;grid-template-columns:1fr auto auto;gap:4px 8px;align-items:center;padding:10px 0;border-bottom:1px solid #1c2618}
.buses{display:flex;gap:4px}
.bus{padding:6px 8px!important;font-size:11px;color:#6d7a6d}
.bus.on{border-color:#d9ff63;color:#d9ff63}
.audio-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.muted{border-color:#ff6b6b;color:#ff9c9c}
.vol{display:grid;grid-template-columns:1fr 44px;gap:8px;align-items:center;grid-column:1/-1}
.vol input{padding:0}.pct{color:#8ba07a;font-size:13px;text-align:right}
details{margin-top:20px;color:#8ba07a;font-size:13px}
#log{max-height:160px;overflow:auto;font-family:ui-monospace,monospace;font-size:12px;margin-top:8px}
#toast{position:fixed;left:16px;right:16px;bottom:16px;max-width:608px;margin:0 auto;background:#233019;border:1px solid #465437;padding:12px 16px;border-radius:10px;text-align:center}
#toast.bad{border-color:#ff6b6b;color:#ffb3b3}
</style></head><body>
<header><span class="logo">SYRUDAS <b>REMOTE</b></span><span id="conn" class="dot" title="Connection status"></span><button id="bye" hidden>Disconnect</button></header>
<section id="connect"><p>Control this Syrudas session from any browser on this computer.</p><input id="token" type="password" placeholder="Session access token" autocomplete="off"><button id="go">Connect</button><small>The token is in Syrudas under Production workspace → Remote. The “Copy connect link” button there opens this page already connected. Tokens rotate every session and never leave this localhost server.</small></section>
<main id="app" hidden>
<div class="badges"><b id="project">Syrudas</b><span id="liveBadge" class="badge" hidden>LIVE</span><span id="recBadge" class="badge rec" hidden>REC</span></div>
<div id="stats" class="stats">Waiting for stats…</div>
<div class="transport"><button id="liveBtn" class="big">Go live</button><button id="takeBtn" class="big">Take</button><button id="recBtn" class="big">Record</button></div>
<h2>Scenes</h2><div id="scenesMain" class="grid"></div>
<div id="vertWrap" hidden><h2>Vertical 9:16</h2><div id="scenesVert" class="grid"></div></div>
<h2>Audio</h2><div id="audio"></div>
<details><summary>Event log</summary><div id="log"></div></details>
</main>
<div id="toast" hidden></div>
<script>
var S={token:'',es:null,status:null};
function $(id){return document.getElementById(id)}
function toast(msg,bad){var t=$('toast');t.textContent=msg;t.className=bad?'bad':'';t.hidden=false;clearTimeout(t._h);t._h=setTimeout(function(){t.hidden=true},4500)}
function errToast(e){toast((e.code?e.code+' — ':'')+(e.message||'Request failed'),true)}
function api(path,method,body){return fetch(path,{method:method||'GET',headers:{Authorization:'Bearer '+S.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}).then(function(r){return r.json().catch(function(){return{}}).then(function(data){if(!r.ok){var e=new Error(data.error||('HTTP '+r.status));e.code=data.code||('http_'+r.status);throw e}return data})})}
function setConn(on){$('conn').className='dot'+(on?' on':'')}
function renderScenes(scenes){
  function paint(box,list){box.replaceChildren.apply(box,list.map(function(s){var b=document.createElement('button');b.className='scene'+(s.active?' active':'');b.textContent=s.name;b.onclick=function(){api('/api/v1/scenes/select','POST',{sceneId:s.id,canvas:s.canvas}).then(function(res){renderScenes(res.scenes||[])}).catch(errToast)};return b}))}
  var vert=scenes.filter(function(s){return s.canvas==='vertical'});
  paint($('scenesMain'),scenes.filter(function(s){return s.canvas!=='vertical'}));
  $('vertWrap').hidden=!vert.length;paint($('scenesVert'),vert);
}
function renderStatus(st){S.status=st;$('project').textContent=st.name||'Syrudas';$('liveBadge').hidden=!(st.streaming||st.verticalStreaming);$('recBadge').hidden=!st.recording;$('liveBtn').textContent=st.streaming?'Stop stream':'Go live';$('recBtn').textContent=st.recording?'Stop record':'Record';renderScenes(st.scenes||[])}
function refresh(){api('/api/v1/status').then(renderStatus).catch(function(e){if(e.code==='unauthorized')disconnect();else errToast(e)})}
function busBtn(src,bus){
  var on=(src.buses||['main','vertical']).indexOf(bus)>=0;
  var b=document.createElement('button');b.className='bus'+(on?' on':'');b.textContent=bus==='main'?'Main':'9:16';
  b.title=(bus==='main'?'Main 16:9 mix':'Vertical 9:16 mix')+(on?' — fed':' — not fed');
  b.onclick=function(){var body={sourceId:src.id};body[bus==='main'?'mixMain':'mixVertical']=!on;api('/api/v1/audio/buses','POST',body).then(loadAudio).catch(errToast)};
  return b
}
function renderAudio(list){var box=$('audio');box.replaceChildren.apply(box,list.map(function(src){
  var row=document.createElement('div');row.className='audio-row';
  var name=document.createElement('span');name.className='audio-name';name.textContent=src.name+(src.connected?'':' (offline)');
  var mute=document.createElement('button');mute.textContent=src.muted?'Muted':'Mute';mute.className=src.muted?'muted':'';
  mute.onclick=function(){api('/api/v1/audio/mute','POST',{sourceId:src.id}).then(loadAudio).catch(errToast)};
  var buses=document.createElement('span');buses.className='buses';buses.append(busBtn(src,'main'),busBtn(src,'vertical'));
  var vol=document.createElement('div');vol.className='vol';
  var slider=document.createElement('input');slider.type='range';slider.min=0;slider.max=100;slider.value=src.volume;slider.setAttribute('aria-label',src.name+' volume');
  var pct=document.createElement('span');pct.className='pct';pct.textContent=src.volume+'%';
  slider.oninput=function(){pct.textContent=slider.value+'%'};
  slider.onchange=function(){api('/api/v1/audio/volume','POST',{sourceId:src.id,volume:Number(slider.value)}).catch(errToast)};
  vol.append(slider,pct);row.append(name,mute,buses,vol);return row}))}
function loadAudio(){api('/api/v1/audio').then(function(r){renderAudio(r.sources||[])}).catch(errToast)}
function logEvent(t){var l=$('log'),d=document.createElement('div');d.textContent=new Date().toLocaleTimeString()+'  '+t;l.prepend(d);while(l.children.length>30)l.lastChild.remove()}
function subscribe(){
  if(S.es)S.es.close();
  var es=new EventSource('/api/v1/events?stats=2&token='+encodeURIComponent(S.token));S.es=es;
  es.addEventListener('connected',function(){setConn(true)});
  es.onerror=function(){setConn(false)};
  es.addEventListener('stats',function(ev){try{var s=JSON.parse(ev.data);var m=s.main||{};$('stats').textContent='Encoder '+(m.state||'idle')+' · '+(m.fps||0)+' fps · '+Math.round(m.bitrate||0)+' kbps · render '+(s.renderFps||0)+' fps · '+(s.rules||0)+' rules active'}catch(e){}});
  ['stream.started','stream.stopped','record.started','record.stopped','scene.changed'].forEach(function(t){es.addEventListener(t,function(){logEvent(t);refresh()})});
  es.addEventListener('destination.offline',function(){logEvent('destination.offline');toast('A destination went offline — check the studio',true)});
  es.addEventListener('destination.recovered',function(){logEvent('destination.recovered');toast('Destination recovered')});
}
function connect(token){
  if(!token)return;
  S.token=token;
  api('/api/v1/status').then(function(st){
    localStorage.setItem('emit-remote-token',token);
    $('connect').hidden=true;$('app').hidden=false;$('bye').hidden=false;
    renderStatus(st);loadAudio();subscribe();setConn(true);
  }).catch(function(e){localStorage.removeItem('emit-remote-token');errToast(e)});
}
function disconnect(){if(S.es)S.es.close();S.es=null;S.token='';localStorage.removeItem('emit-remote-token');$('app').hidden=true;$('bye').hidden=true;$('connect').hidden=false;$('token').value='';setConn(false)}
$('go').onclick=function(){connect($('token').value.trim())};
$('token').addEventListener('keydown',function(ev){if(ev.key==='Enter')connect($('token').value.trim())});
$('bye').onclick=disconnect;
$('liveBtn').onclick=function(){var stop=S.status&&S.status.streaming;api('/api/v1/stream/'+(stop?'stop':'start'),'POST').then(refresh).catch(errToast)};
$('recBtn').onclick=function(){var stop=S.status&&S.status.recording;api('/api/v1/record/'+(stop?'stop':'start'),'POST').then(refresh).catch(errToast)};
$('takeBtn').onclick=function(){api('/api/v1/transition/take','POST').then(function(){toast('Transition taken')}).catch(errToast)};
var hashToken=new URLSearchParams(location.hash.slice(1)).get('token')||'';
if(hashToken)history.replaceState(null,'',location.pathname);
var initial=hashToken||localStorage.getItem('emit-remote-token')||'';
if(initial){$('token').value=initial;connect(initial)}
</script></body></html>`

/**
 * Actionable next-step hints for common failure codes, so an error response
 * tells the caller how to fix it instead of leaving them to guess (a recurring
 * complaint with the OBS/Streamlabs APIs).
 */
const HINTS = {
  unauthorized: 'Copy the current session token from Syrudas → Production workspace → Remote. It rotates on every server start.',
  rate_limited: 'Wait for the Retry-After interval, or subscribe to /api/v1/events instead of polling.',
  unsupported_command: 'See the commands list in GET /api/v1.',
  not_found: 'See the endpoint list in GET /api/v1.',
  method_not_allowed: 'Check the method for this route in GET /api/v1.',
  invalid_json: 'Send a JSON object body with Content-Type: application/json.',
  body_too_large: 'Bodies are capped at 32 KB; split the request.',
  empty_batch: 'Send 1-32 entries under "commands".',
  already_running: 'The studio is already in the requested state — safe to treat as success in idempotent scripts.',
  not_running: 'Nothing is running; start it first, or treat as success when stopping idempotently.',
  scene_not_found: 'Call GET /api/v1/scenes for current scene IDs — they change when scenes are renamed or re-imported.',
  source_not_found: 'Call GET /api/v1/audio for current source IDs.',
  layer_not_found: 'Layer IDs come from project state; refresh from the studio before retrying.',
  missing_layer: 'Provide layerId; get current IDs from the studio project state.',
  invalid_volume: 'Provide "volume" as a number between 0 and 100.',
  missing_bus: 'Provide mixMain and/or mixVertical as booleans; get source IDs from GET /api/v1/audio.',
  invalid_buses: 'A source must feed at least one mix bus — use audio.mute to silence it everywhere.',
  start_failed: 'Check that destinations are enabled, settings are compatible, and session keys are present.',
  stop_failed: 'The output did not stop cleanly; check studio logs before retrying.',
  finalize_failed: 'The recording did not finalize cleanly; check disk space and the recording path.',
  command_rejected: 'The studio rejected the command; check the current studio state and retry.',
}

class HttpError extends Error {
  constructor(status, code, message, retryAfter) {
    super(message)
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

/** SSE write that survives a dead socket: async stream errors must not crash the main process. */
function writeEvent(client, payload) {
  const response = client.response
  if (!response || response.writableEnded || response.destroyed || !response.writable) return false
  try {
    response.write(payload)
    return true
  } catch {
    return false
  }
}

function sendJson(response, status, payload, extraHeaders = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json', ...extraHeaders })
  response.end(JSON.stringify(payload))
}

function sendError(response, error) {
  const status = error instanceof HttpError ? error.status : 400
  const code = error instanceof HttpError ? error.code : 'bad_request'
  const headers = error instanceof HttpError && error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {}
  const body = { ok: false, error: error instanceof Error ? error.message : 'Invalid request', code }
  if (HINTS[code]) body.hint = HINTS[code]
  sendJson(response, status, body, headers)
}

async function readJsonBody(request) {
  let body = ''
  for await (const chunk of request) {
    body += chunk
    if (body.length > MAX_BODY) throw new HttpError(413, 'body_too_large', 'Request body is too large')
  }
  try {
    return JSON.parse(body || '{}')
  } catch {
    throw new HttpError(400, 'invalid_json', 'The request body is not valid JSON')
  }
}

/** Normalize a studio result into the v2 envelope: stable code on failure, requestId echo. */
function present(result, requestId) {
  const out = { ...(result ?? { ok: true }) }
  if (out.ok === false && !out.code) out.code = 'command_rejected'
  if (out.ok === false && HINTS[out.code] && !out.hint) out.hint = HINTS[out.code]
  if (typeof requestId === 'string' && requestId) out.requestId = requestId.slice(0, 80)
  return out
}

export class RemoteControlServer {
  constructor(onCommand) {
    this.onCommand = onCommand
    this.server = null
    this.token = ''
    this.url = ''
    this.eventClients = new Set()
    this.rateBuckets = new Map()
    this.heartbeat = null
  }

  checkRateLimit(request) {
    const key = request.socket.remoteAddress ?? 'loopback'
    const now = Date.now()
    let bucket = this.rateBuckets.get(key)
    if (!bucket || now > bucket.resetAt) {
      bucket = { count: 0, resetAt: now + RATE_WINDOW_MS }
      this.rateBuckets.set(key, bucket)
    }
    bucket.count += 1
    request.rateLimit = { limit: RATE_LIMIT, remaining: Math.max(0, RATE_LIMIT - bucket.count), reset: Math.ceil(bucket.resetAt / 1000) }
    if (bucket.count > RATE_LIMIT) {
      throw new HttpError(429, 'rate_limited', 'Too many requests — check RateLimit-Reset and slow down', Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)))
    }
  }

  authorized(request) {
    const supplied = String(request.headers.authorization ?? '')
    const expected = `Bearer ${this.token}`
    return supplied.length === expected.length && timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
  }

  /** SSE subscribers. Browsers cannot send headers on EventSource, so the token is accepted as a query parameter on this route only. */
  authorizedEventStream(request) {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const supplied = url.searchParams.get('token') ?? ''
      return supplied.length === this.token.length && timingSafeEqual(Buffer.from(supplied), Buffer.from(this.token))
    } catch {
      return false
    }
  }

  emitEvent(type, data = {}) {
    const name = String(type).replace(/[^a-z0-9._-]/gi, '').slice(0, 60)
    if (!name) return
    const payload = `event: ${name}\ndata: ${JSON.stringify(data).slice(0, 4096)}\n\n`
    for (const client of this.eventClients) {
      if (client.filter.size && !client.filter.has(name)) continue
      writeEvent(client, payload)
    }
  }

  async runCommand(action, payload) {
    if (!COMMANDS.has(action)) throw new HttpError(400, 'unsupported_command', `Unsupported command: ${String(action).slice(0, 60)}`)
    return this.onCommand(action, {
      sceneId: String(payload?.sceneId ?? '').slice(0, 120),
      canvas: payload?.canvas === 'vertical' ? 'vertical' : 'main',
      sourceId: String(payload?.sourceId ?? '').slice(0, 120),
      layerId: String(payload?.layerId ?? '').slice(0, 120),
      visible: payload?.visible,
      mixMain: typeof payload?.mixMain === 'boolean' ? payload.mixMain : undefined,
      mixVertical: typeof payload?.mixVertical === 'boolean' ? payload.mixVertical : undefined,
      volume: typeof payload?.volume === 'number' ? Math.max(0, Math.min(100, payload.volume)) : undefined,
    })
  }

  async route(request, response) {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname
    const method = request.method ?? 'GET'

    if (method === 'GET' && path === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" })
      response.end(page)
      return
    }
    // Reachability probe: proves the API is up without revealing anything.
    if (method === 'GET' && path === '/api/v1/ping') {
      sendJson(response, 200, { ok: true, api: 'emit-remote', version: API_VERSION })
      return
    }
    if (path === '/api/v1/events') {
      if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET for the event stream')
      if (!this.authorizedEventStream(request)) throw new HttpError(401, 'unauthorized', 'Valid bearer token required')
      const filter = new Set((url.searchParams.get('events') ?? '').split(',').map((item) => item.trim()).filter((item) => EVENT_TYPES.includes(item)))
      const statsSeconds = Math.max(0, Math.min(10, Number(url.searchParams.get('stats')) || 0))
      const socket = response.socket
      socket.setTimeout(0) // Event streams stay open; heartbeats keep them alive.
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive' })
      // A dropped connection emits async 'error' on the response stream; an
      // unhandled one throws in the main process.
      response.on('error', () => {})
      response.write(`retry: 3000\nevent: connected\ndata: {"ok":true,"version":${API_VERSION}}\n\n`)
      const client = { socket, response, filter, statsTimer: null }
      if (statsSeconds >= 1) {
        client.statsTimer = setInterval(async () => {
          try {
            const stats = await this.onCommand('stats.get', {})
            const payload = `event: stats\ndata: ${JSON.stringify(stats ?? {}).slice(0, 4096)}\n\n`
            if (!filter.size || filter.has('stats')) writeEvent(client, payload)
          } catch { /* The studio is busy; the next tick retries. */ }
        }, statsSeconds * 1000)
        client.statsTimer.unref?.()
      }
      this.eventClients.add(client)
      socket.on('close', () => { if (client.statsTimer) clearInterval(client.statsTimer); this.eventClients.delete(client) })
      return
    }
    if (!this.authorized(request)) throw new HttpError(401, 'unauthorized', 'Valid bearer token required')
    this.checkRateLimit(request)
    const rateHeaders = { 'RateLimit-Limit': String(RATE_LIMIT), 'RateLimit-Remaining': String(request.rateLimit.remaining), 'RateLimit-Reset': String(request.rateLimit.reset) }
    const send = async (action, payload = {}, requestId) => {
      const result = present(await this.runCommand(action, payload), requestId)
      sendJson(response, result.ok === false ? 409 : 200, result, rateHeaders)
    }

    if (path === '/api/v1') {
      if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET')
      sendJson(response, 200, {
        ok: true,
        api: 'emit-remote',
        version: API_VERSION,
        endpoints: ENDPOINTS,
        commands: [...COMMANDS],
        events: EVENT_TYPES,
        rateLimit: { limit: RATE_LIMIT, windowSeconds: RATE_WINDOW_MS / 1000, headers: ['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset'] },
        errorHints: Object.keys(HINTS),
        examples: {
          webRemote: `${this.url}/#token=<session-token>`,
          status: `curl -H "Authorization: Bearer <session-token>" ${this.url}/api/v1/status`,
          goLive: `curl -X POST -H "Authorization: Bearer <session-token>" ${this.url}/api/v1/stream/start`,
          events: `curl -N "${this.url}/api/v1/events?token=<session-token>&events=stream.started,scene.changed&stats=2"`,
          batch: `curl -X POST -H "Authorization: Bearer <session-token>" -H "Content-Type: application/json" -d "{\\"commands\\":[{\\"action\\":\\"scene.select\\",\\"sceneId\\":\\"SCENE_ID\\"}]}" ${this.url}/api/v1/batch`,
        },
      }, rateHeaders)
      return
    }

    // Legacy single-command channel (kept for compatibility).
    if (path === '/api/v1/command') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST for commands')
      const command = await readJsonBody(request)
      const result = present(await this.runCommand(String(command.action ?? ''), command), typeof command.requestId === 'string' ? command.requestId : undefined)
      sendJson(response, result.ok === false ? 409 : 200, result, rateHeaders)
      return
    }

    if (path === '/api/v1/status') {
      if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET')
      await send('status.get')
    } else if (path === '/api/v1/stats') {
      if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET')
      await send('stats.get')
    } else if (path === '/api/v1/scenes') {
      if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET')
      await send('scene.list')
    } else if (path === '/api/v1/scenes/select') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      const body = await readJsonBody(request)
      await send('scene.select', body, body.requestId)
    } else if (path === '/api/v1/audio') {
      if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET')
      await send('audio.get')
    } else if (path === '/api/v1/audio/mute') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      const body = await readJsonBody(request)
      await send('audio.mute', body, body.requestId)
    } else if (path === '/api/v1/audio/volume') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      const body = await readJsonBody(request)
      await send('audio.volume', body, body.requestId)
    } else if (path === '/api/v1/audio/buses') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      const body = await readJsonBody(request)
      await send('audio.buses', body, body.requestId)
    } else if (path === '/api/v1/stream/start') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      await send('stream.start')
    } else if (path === '/api/v1/stream/stop') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      await send('stream.stop')
    } else if (path === '/api/v1/record/start') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      await send('record.start')
    } else if (path === '/api/v1/record/stop') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      await send('record.stop')
    } else if (path === '/api/v1/transition/take') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      await send('transition.take')
    } else if (path === '/api/v1/layers/visibility') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      const body = await readJsonBody(request)
      await send('layer.visibility', body, body.requestId)
    } else if (path === '/api/v1/batch') {
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST')
      const body = await readJsonBody(request)
      const commands = Array.isArray(body.commands) ? body.commands.slice(0, 32) : null
      if (!commands?.length) throw new HttpError(400, 'empty_batch', 'Provide between 1 and 32 commands')
      const stopOnError = body.stopOnError !== false
      const results = []
      for (const entry of commands) {
        const action = String(entry?.action ?? '')
        try {
          results.push({ action, ...present(await this.runCommand(action, entry), typeof entry?.requestId === 'string' ? entry.requestId : undefined) })
          if (results.at(-1).ok === false && stopOnError) break
        } catch (error) {
          results.push({ action, ok: false, error: error instanceof Error ? error.message : 'Command failed', code: error instanceof HttpError ? error.code : 'command_failed' })
          if (stopOnError) break
        }
      }
      sendJson(response, 200, { ok: results.every((result) => result.ok !== false), results, executed: results.length, attempted: commands.length }, rateHeaders)
    } else {
      throw new HttpError(404, 'not_found', 'Not found')
    }
  }

  async start() {
    if (this.server) return { ok: true, url: this.url, token: this.token }
    this.token = randomBytes(32).toString('base64url')
    const server = http.createServer((request, response) => {
      response.setHeader('X-Content-Type-Options', 'nosniff')
      response.setHeader('Referrer-Policy', 'no-referrer')
      response.setHeader('Cache-Control', 'no-store')
      this.route(request, response).catch((error) => {
        if (!response.headersSent) sendError(response, error)
        if (!response.socket?.destroyed && response.writable) response.end()
      })
    })
    server.on('connection', (socket) => socket.setTimeout(15_000))
    this.heartbeat = setInterval(() => {
      for (const client of this.eventClients) writeEvent(client, `: heartbeat ${Date.now()}\n\n`)
    }, SSE_HEARTBEAT_MS)
    this.heartbeat.unref?.()
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => reject(error)
        server.once('error', onError)
        server.listen(0, '127.0.0.1', () => { server.off('error', onError); resolve() })
      })
    } catch (error) {
      // A failed start must leave nothing behind — a stale this.server makes
      // the next start() report success with an empty URL.
      clearInterval(this.heartbeat)
      this.heartbeat = null
      server.close?.(() => {})
      throw error
    }
    // Post-listen server errors must not become uncaught exceptions in main.
    server.on('error', () => { /* listeners close over their own sockets */ })
    this.server = server
    const address = server.address()
    this.url = `http://127.0.0.1:${address.port}`
    return { ok: true, url: this.url, token: this.token }
  }

  async stop() {
    const server = this.server
    this.server = null
    this.url = ''
    this.token = ''
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
    this.rateBuckets.clear()
    for (const client of this.eventClients) { if (client.statsTimer) clearInterval(client.statsTimer); client.socket.destroy() }
    this.eventClients.clear()
    if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)) }
    return { ok: true }
  }
}
