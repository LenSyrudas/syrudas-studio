import assert from 'node:assert/strict'
import { validateBrowserSource } from './browser-policy.mjs'

assert.equal(validateBrowserSource('browser-overlay-1', 'https://example.com/overlay'), 'https://example.com/overlay')
for (const url of ['file:///C:/secret.txt', 'javascript:alert(1)', 'data:text/html,test', 'https://user:password@example.com']) {
  assert.throws(() => validateBrowserSource('browser-overlay-1', url))
}
assert.throws(() => validateBrowserSource('../other', 'https://example.com'))
console.log(JSON.stringify({ browserSourceValidation: true }))
