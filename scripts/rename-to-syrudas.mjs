// One-shot brand rename: Syrudas -> Syrudas
// Covers brand tokens only; event-emitter `.emit(` calls and the legacy
// native/emit-gpu module are intentionally untouched.
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

const REPLACEMENTS = [
  ['Syrudas', 'Syrudas'],
  ['Syrudas', 'Syrudas'],
  ['syrudas', 'syrudas'],
  ['SyrudasNativeBridge', 'SyrudasNativeBridge'],
  ['syrudasNative', 'syrudasNative'],
  ['SyrudasExtension', 'SyrudasExtension'],
  ['createSyrudasEngine', 'createSyrudasEngine'],
  ['syrudas-browser-', 'syrudas-browser-'],
  ['syrudas-project', 'syrudas-project'],
  ['.syrudas.json', '.syrudas.json'],
  ['SYRUDAS_', 'SYRUDAS_'],
  ['syrudas-engine', 'syrudas-engine'],
  ['syrudas:', 'syrudas:'],
]

const REGEXES = [
  [/\bEMIT\b(?!_)/g, 'SYRUDAS'],
  [/\bEmit\b/g, 'Syrudas'],
]

const EXTENSIONS = new Set(['.ts', '.tsx', '.mjs', '.cjs', '.js', '.md', '.html', '.cmd', '.py', '.json'])
const SCAN_DIRS = ['src', 'native', 'tests', 'scripts', 'qa-artifacts']
const SCAN_FILES = ['package.json', 'index.html', 'README.md', 'CREDITS.md']
const SKIP = new Set([
  path.join(ROOT, 'native', 'emit-gpu.mjs'),
])

let touched = 0
function processFile(file) {
  if (SKIP.has(file)) return
  if (file.includes(`${path.sep}native${path.sep}emit-gpu${path.sep}`)) return
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { return }
  const original = text
  for (const [from, to] of REPLACEMENTS) text = text.split(from).join(to)
  for (const [re, to] of REGEXES) text = text.replace(re, to)
  if (text !== original) {
    fs.writeFileSync(file, text)
    touched++
    console.log('updated', path.relative(ROOT, file))
  }
}

function walk(dir) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (EXTENSIONS.has(path.extname(entry.name))) processFile(full)
  }
}

for (const dir of SCAN_DIRS) walk(path.join(ROOT, dir))
for (const file of SCAN_FILES) processFile(path.join(ROOT, file))

// Rename the (unreferenced, packaging-excluded) engine file for consistency
const oldEngine = path.join(ROOT, 'native', 'syrudas-engine.mjs')
const newEngine = path.join(ROOT, 'native', 'syrudas-engine.mjs')
if (fs.existsSync(oldEngine)) {
  fs.renameSync(oldEngine, newEngine)
  console.log('renamed native/syrudas-engine.mjs -> native/syrudas-engine.mjs')
}
console.log(`done: ${touched} files updated`)
