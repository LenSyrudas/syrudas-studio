// Generates obs.def from the vendored obs.dll exports so link.exe can produce
// an import library without the full OBS build tree.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dumpbin = process.env.DUMPBIN || 'dumpbin.exe'
const dll = fileURLToPath(new URL('./runtime/bin/64bit/obs.dll', import.meta.url))
const out = fileURLToPath(new URL('./bin/obs.def', import.meta.url))

const text = execFileSync(dumpbin, ['-exports', dll], { maxBuffer: 64 * 1024 * 1024 }).toString()
const names = []
let inExports = false
for (const line of text.split(/\r?\n/)) {
  if (/ordinal\s+hint\s+RVA\s+name/i.test(line)) { inExports = true; continue }
  if (!inExports) continue
  const match = line.trim().match(/^\d+\s+[0-9A-F]+\s+[0-9A-F]+\s+(\S+)/)
  if (match) names.push(match[1])
  else if (line.trim() !== '' && names.length > 0) break
}
if (!names.length) throw new Error('no exports found in obs.dll')
writeFileSync(out, 'LIBRARY obs\nEXPORTS\n' + names.map((n) => '  ' + n).join('\n') + '\n')
console.log(`obs.def written with ${names.length} exports`)
