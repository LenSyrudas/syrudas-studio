// CDP driver: evaluate an expression in the Syrudas main window.
// Usage: node cdp-eval.mjs "<js expression>"
const targetId = process.argv[2] || 'F82694E849B4F1A54EE79815DB128F98'
const expr = process.argv[3]
if (!expr) { console.error('usage: cdp-eval.mjs <targetId> <expr>'); process.exit(2) }

const list = await fetch('http://localhost:9333/json').then((r) => r.json())
const target = list.find((t) => t.id === targetId) ?? list.find((t) => /Syrudas/.test(t.title ?? ''))
if (!target) { console.error('target not found'); process.exit(1) }

const ws = new WebSocket(target.webSocketDebuggerUrl)
const result = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('cdp timeout')), 30000)
  ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }))
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id !== 1) return
    clearTimeout(timer)
    resolve(msg.result)
  }
  ws.onerror = (err) => { clearTimeout(timer); reject(err) }
})
ws.close()
console.log(JSON.stringify(result, null, 1)?.slice(0, 4000))
