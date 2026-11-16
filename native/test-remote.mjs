import assert from 'node:assert/strict'
import { RemoteControlServer } from './remote.mjs'

const calls = []
const remote = new RemoteControlServer(async (action, payload) => {
  calls.push({ action, payload })
  if (action === 'scene.select' && payload.sceneId === 'missing') return { ok: false, error: 'Scene not found' }
  return { ok: true, action, payload, scenes: [] }
})
const auth = (token) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' })

try {
  const session = await remote.start()
  assert.match(session.url, /^http:\/\/127\.0\.0\.1:\d+$/)

  // Unauthenticated reachability probe leaks nothing but liveness
  const ping = await fetch(`${session.url}/api/v1/ping`)
  assert.equal(ping.status, 200)
  const pingBody = await ping.json()
  assert.equal(pingBody.ok, true)
  assert.equal('token' in pingBody, false)

  // Self-describing discovery document
  const discovery = await fetch(`${session.url}/api/v1`, { headers: auth(session.token) })
  assert.equal(discovery.status, 200)
  const doc = await discovery.json()
  assert.equal(doc.version, 2)
  assert.ok(doc.endpoints.length >= 15)
  assert.ok(doc.commands.includes('scene.select'))
  assert.ok(doc.events.includes('scene.changed'))
  assert.ok(doc.rateLimit.headers.includes('RateLimit-Remaining'))
  assert.ok(doc.examples.webRemote.includes('#token='))
  assert.ok(doc.examples.status.includes('/api/v1/status'))
  assert.ok(doc.errorHints.includes('already_running'))

  // The built-in web remote: served over the same origin, self-connecting via #token=
  const home = await fetch(`${session.url}/`)
  assert.equal(home.status, 200)
  assert.match(home.headers.get('content-type') ?? '', /text\/html/)
  const html = await home.text()
  assert.ok(html.includes('Syrudas Remote'))
  assert.ok(html.includes('EventSource'))
  assert.ok(html.includes('location.hash'))
  assert.ok(html.includes('/api/v1/scenes/select'))

  // Errors carry an actionable hint alongside the stable code
  const rejected = await fetch(`${session.url}/api/v1/status`)
  assert.equal(rejected.status, 401)
  const rejectedBody = await rejected.json()
  assert.equal(rejectedBody.code, 'unauthorized')
  assert.ok(rejectedBody.hint.includes('token'))

  // Transparent rate limiting on every authenticated response
  const rl = await fetch(`${session.url}/api/v1/stats`, { headers: auth(session.token) })
  assert.equal(rl.headers.get('ratelimit-limit'), '120')
  assert.ok(Number(rl.headers.get('ratelimit-remaining')) >= 0)
  assert.ok(Number(rl.headers.get('ratelimit-reset')) > 0)

  // Legacy command channel still works, with requestId correlation
  const accepted = await fetch(`${session.url}/api/v1/command`, { method: 'POST', headers: auth(session.token), body: JSON.stringify({ action: 'scene.select', sceneId: 'main', requestId: 'req-7' }) })
  assert.equal(accepted.status, 200)
  const acceptedBody = await accepted.json()
  assert.equal(acceptedBody.payload.sceneId, 'main')
  assert.equal(acceptedBody.requestId, 'req-7')

  // Unknown commands carry a stable machine-readable code
  const invalid = await fetch(`${session.url}/api/v1/command`, { method: 'POST', headers: auth(session.token), body: JSON.stringify({ action: 'filesystem.read' }) })
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).code, 'unsupported_command')

  // Studio conflicts map to 409 AND get a normalized code even if the studio omitted one
  const conflict = await fetch(`${session.url}/api/v1/command`, { method: 'POST', headers: auth(session.token), body: JSON.stringify({ action: 'scene.select', sceneId: 'missing' }) })
  assert.equal(conflict.status, 409)
  const conflictBody = await conflict.json()
  assert.equal(conflictBody.code, 'command_rejected')
  assert.ok(conflictBody.hint)

  // REST resources
  const scenes = await fetch(`${session.url}/api/v1/scenes`, { headers: auth(session.token) })
  assert.equal(scenes.status, 200)
  assert.equal(calls.at(-1).action, 'scene.list')
  const select = await fetch(`${session.url}/api/v1/scenes/select`, { method: 'POST', headers: auth(session.token), body: JSON.stringify({ sceneId: 'main', canvas: 'vertical', requestId: 'sel-1' }) })
  assert.equal(select.status, 200)
  assert.equal((await select.json()).requestId, 'sel-1')
  assert.equal(calls.at(-1).payload.canvas, 'vertical')

  // Audio bus splitting over REST: flags pass through sanitized, requestId echoes
  const buses = await fetch(`${session.url}/api/v1/audio/buses`, { method: 'POST', headers: auth(session.token), body: JSON.stringify({ sourceId: 'mic-1', mixVertical: false, requestId: 'bus-1' }) })
  assert.equal(buses.status, 200)
  assert.equal((await buses.json()).requestId, 'bus-1')
  assert.equal(calls.at(-1).action, 'audio.buses')
  assert.equal(calls.at(-1).payload.sourceId, 'mic-1')
  assert.equal(calls.at(-1).payload.mixVertical, false)
  assert.equal(calls.at(-1).payload.mixMain, undefined)

  // Method and route discipline
  const wrongMethod = await fetch(`${session.url}/api/v1/scenes`, { method: 'DELETE', headers: auth(session.token) })
  assert.equal(wrongMethod.status, 405)
  assert.equal((await wrongMethod.json()).code, 'method_not_allowed')
  const missing = await fetch(`${session.url}/api/v1/nope`, { headers: auth(session.token) })
  assert.equal(missing.status, 404)

  // Malformed JSON is a 400, not a crash
  const badJson = await fetch(`${session.url}/api/v1/command`, { method: 'POST', headers: auth(session.token), body: '{oops' })
  assert.equal(badJson.status, 400)
  assert.equal((await badJson.json()).code, 'invalid_json')

  // Batch: runs in order, echoes actions, stops on first failure by default
  calls.length = 0
  const batch = await fetch(`${session.url}/api/v1/batch`, {
    method: 'POST', headers: auth(session.token),
    body: JSON.stringify({ commands: [{ action: 'scene.select', sceneId: 'main' }, { action: 'scene.select', sceneId: 'missing', requestId: 'b-2' }, { action: 'record.start' }] }),
  })
  assert.equal(batch.status, 200)
  const batchBody = await batch.json()
  assert.equal(batchBody.ok, false)
  assert.equal(batchBody.results.length, 2)
  assert.equal(batchBody.results[0].action, 'scene.select')
  assert.equal(batchBody.results[1].requestId, 'b-2')
  assert.equal(batchBody.executed, 2)
  assert.equal(batchBody.attempted, 3)
  assert.deepEqual(calls.map((call) => call.payload.sceneId), ['main', 'missing'])
  const emptyBatch = await fetch(`${session.url}/api/v1/batch`, { method: 'POST', headers: auth(session.token), body: JSON.stringify({ commands: [] }) })
  assert.equal(emptyBatch.status, 400)
  assert.equal((await emptyBatch.json()).code, 'empty_batch')

  // Server-sent events: token via query, retry directive, per-connection filtering
  const sseRejected = await fetch(`${session.url}/api/v1/events`)
  assert.equal(sseRejected.status, 401)
  const sse = await fetch(`${session.url}/api/v1/events?token=${encodeURIComponent(session.token)}&events=scene.changed`)
  assert.equal(sse.status, 200)
  assert.match(sse.headers.get('content-type') ?? '', /text\/event-stream/)
  remote.emitEvent('stream.started', { ignored: true }) // filtered out for this client
  remote.emitEvent('scene.changed', { sceneId: 'main' })
  const reader = sse.body.getReader()
  const decoder = new TextDecoder()
  let received = ''
  while (!received.includes('event: scene.changed') && received.length < 8192) {
    const { value, done } = await reader.read()
    if (done) break
    received += decoder.decode(value, { stream: true })
  }
  assert.match(received, /retry: 3000/)
  assert.match(received, /event: scene\.changed/)
  assert.ok(!received.includes('stream.started'))
  await reader.cancel()

  // Opt-in stats push removes the need to poll
  const statsStream = await fetch(`${session.url}/api/v1/events?token=${encodeURIComponent(session.token)}&events=stats&stats=1`)
  const statsReader = statsStream.body.getReader()
  let statsReceived = ''
  const deadline = Date.now() + 4000
  while (!statsReceived.includes('event: stats') && Date.now() < deadline) {
    const { value, done } = await statsReader.read()
    if (done) break
    statsReceived += decoder.decode(value, { stream: true })
  }
  assert.match(statsReceived, /event: stats/)
  await statsReader.cancel()

  // Rate limiting kicks in past 120 requests per minute per client, with Retry-After
  let last = null
  for (let index = 0; index < 130; index += 1) {
    last = await fetch(`${session.url}/api/v1/stats`, { headers: auth(session.token) })
    if (last.status === 429) break
  }
  assert.equal(last.status, 429)
  assert.ok(Number(last.headers.get('retry-after')) >= 1)
  assert.equal((await last.json()).code, 'rate_limited')

  console.log(JSON.stringify({ loopbackAuthentication: true, commandValidation: true, restRoutes: true, discovery: true, ping: true, rateLimitHeaders: true, requestIdEcho: true, codedConflicts: true, errorHints: true, batch: true, sseFiltering: true, rateLimited: true, webRemote: true, remoteUrl: session.url }))
} finally { await remote.stop() }
