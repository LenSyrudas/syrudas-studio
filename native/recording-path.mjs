// Recording destination logic — pure, so it can be unit-tested without Electron.
// The default path is one click with no modal dialog: recordings simply land
// in <Videos>/Syrudas Recordings/ with timestamped names. Users can change the
// folder once in the Record tab; a native picker is optional, never blocking.
import fs from 'node:fs'
import path from 'node:path'

export const RECORDING_FOLDER_BASENAME = 'Syrudas Recordings'
export const RECORDING_FORMATS = ['mkv', 'flv', 'mp4']

export function defaultRecordingFolder(videosPath) {
  return path.join(videosPath, RECORDING_FOLDER_BASENAME)
}

export function normalizeRecordingFormat(format) {
  return RECORDING_FORMATS.includes(format) ? format : 'mkv'
}

/** Timestamped unique-enough filename for the local recording, in the given folder. */
export function suggestRecordingFile(folder, format = 'mkv', now = new Date()) {
  const ext = normalizeRecordingFormat(format)
  // ISO stamp keeps lexicographic order and is filesystem-safe on Windows
  // (colons and periods are illegal in names).
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  return path.join(folder, `Syrudas recording ${stamp}.${ext}`)
}

/** Create the recordings folder when missing; nested paths are fine. */
export function ensureRecordingFolder(folder) {
  fs.mkdirSync(folder, { recursive: true })
  return folder
}

/** Read the user's saved folder preference; falls back to the default when missing/invalid. */
export function readRecordingFolderPreference(configPath, videosPath) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8')
    const saved = JSON.parse(raw)
    if (typeof saved?.folder === 'string' && path.isAbsolute(saved.folder) && !saved.folder.includes('\0')) return saved.folder
  } catch { /* missing, unreadable, or corrupt preferences: default applies */ }
  return defaultRecordingFolder(videosPath)
}

export function writeRecordingFolderPreference(configPath, folder) {
  fs.writeFileSync(configPath, JSON.stringify({ folder }, null, 2), 'utf8')
  return folder
}