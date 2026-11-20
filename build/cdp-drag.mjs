// CDP real-input drag: node cdp-drag.mjs
const list = await fetch('http://localhost:9333/json').then((r) => r.json())
const target = list.find((t) => /Syrudas/.test(t.title ?? ''))
const ws = new WebSocket(target.webSocketDebuggerUrl)
let idc = 0
const pending = new Map()
const send = (method, params) => new Promise((resolve, reject) => {
  const id = ++idc
  pending.set(id, { resolve, reject })
  ws.send(JSON.stringify({ id, method, params }))
})
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id).resolve(m.result); pending.delete(m.id) } }
await new Promise((r) => { ws.onopen = r })

// find the east handle center
const { result } = await send('Runtime.evaluate', { expression: `(() => { const h = document.querySelector('[data-resize=e]'); const r = h.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }) })()`, returnByValue: true })
const { x, y } = JSON.parse(result.value)
const ALT = 1
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers: ALT })
for (let i = 1; i <= 10; i++) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - i * 12, y, button: 'left', buttons: 1, modifiers: ALT })
  await new Promise((r) => setTimeout(r, 30))
}
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - 120, y, button: 'left', buttons: 0, clickCount: 1, modifiers: ALT })
await new Promise((r) => setTimeout(r, 500))
const check = await send('Runtime.evaluate', { expression: `(() => { const fc = [...document.querySelectorAll('.property-section')].find(p => p.innerText.includes('FIT & CROP')); return [...fc.querySelectorAll('input')].map(i => i.value).join(',') })()`, returnByValue: true })
console.log('crop values (top,right,bottom,left):', check.result.value)
ws.close()
