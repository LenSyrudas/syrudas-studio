import path from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'

export const projectMimeTypes = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
}

export async function readProjectText(filePath) {
  const content = await readFile(filePath, 'utf8')
  if (Buffer.byteLength(content, 'utf8') > 512 * 1024 * 1024) throw new Error('Project files must be smaller than 512 MB')
  return content
}

export async function saveProjectText(filePath, content) {
  if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > 512 * 1024 * 1024) throw new Error('Project backups must contain JSON and be smaller than 512 MB')
  JSON.parse(content)
  await writeFile(filePath, content, { encoding: 'utf8', flag: 'w' })
  return { ok: true, path: filePath }
}

export async function readObsAssets(projectPath, raw) {
  const root = path.resolve(path.dirname(projectPath))
  const files = new Set()
  if (!Array.isArray(raw?.sources)) return {}
  for (const source of raw.sources) {
    for (const key of ['file', 'local_file']) {
      if (typeof source?.settings?.[key] === 'string' && source.settings[key]) files.add(source.settings[key])
    }
  }
  const assets = {}
  let total = 0
  for (const original of [...files].slice(0, 40)) {
    try {
      const resolved = path.resolve(root, original)
      const relative = path.relative(root, resolved)
      if (relative.startsWith('..') || path.isAbsolute(relative)) continue
      const mime = projectMimeTypes[path.extname(resolved).toLowerCase()]
      if (!mime) continue
      const data = await readFile(resolved)
      const limit = mime.startsWith('image/') ? 24 * 1024 * 1024 : 256 * 1024 * 1024
      if (!data.length || data.length > limit || total + data.length > 512 * 1024 * 1024) continue
      total += data.length
      assets[original] = { name: path.basename(resolved), mime, data: `data:${mime};base64,${data.toString('base64')}` }
    } catch { /* Missing assets are explicitly listed in the import report. */ }
  }
  return assets
}
