import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  defaultRecordingFolder, normalizeRecordingFormat, suggestRecordingFile,
  ensureRecordingFolder, readRecordingFolderPreference, writeRecordingFolderPreference,
} from '../native/recording-path.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'syrudas-recpath-'))
const videos = path.join(tmp, 'Videos')

test('default folder lives under Videos/Syrudas Recordings', () => {
  assert.equal(defaultRecordingFolder(videos), path.join(videos, 'Syrudas Recordings'))
})

test('suggested file is timestamped inside the folder with the right extension', () => {
  const file = suggestRecordingFile(videos, 'mkv', new Date('2026-12-26T10:20:30.456Z'))
  assert.equal(path.dirname(file), videos)
  assert.ok(path.basename(file).endsWith('.mkv'))
  // Windows-illegal ':' and '.' are replaced in the ISO timestamp.
  assert.ok(!/[:]/.test(path.basename(file)))
  assert.ok(path.basename(file).includes('2026-12-26T10-20-30-456'))
})

test('unknown formats fall back to mkv; flv/mp4 pass through', () => {
  assert.equal(normalizeRecordingFormat('avi'), 'mkv')
  assert.equal(normalizeRecordingFormat(undefined), 'mkv')
  assert.ok(suggestRecordingFile(videos, 'flv').endsWith('.flv'))
  assert.ok(suggestRecordingFile(videos, 'mp4').endsWith('.mp4'))
})

test('two consecutive recordings keep different filenames (millisecond stamps)', () => {
  const a = suggestRecordingFile(videos, 'mkv', new Date('2026-12-26T10:20:30.456Z'))
  const b = suggestRecordingFile(videos, 'mkv', new Date('2026-12-26T10:20:30.457Z'))
  assert.notEqual(a, b)
})

test('ensureRecordingFolder creates nested folders', () => {
  const folder = path.join(tmp, 'a', 'b', 'c')
  ensureRecordingFolder(folder)
  assert.ok(fs.statSync(folder).isDirectory())
})

test('missing preference file falls back to the default folder', () => {
  assert.equal(readRecordingFolderPreference(path.join(tmp, 'nope.json'), videos), defaultRecordingFolder(videos))
})

test('saved folder preference round-trips; corrupt or relative values fall back', () => {
  const config = path.join(tmp, 'pref.json')
  const custom = path.join(tmp, 'Elsewhere', 'My Clips')
  writeRecordingFolderPreference(config, custom)
  assert.equal(readRecordingFolderPreference(config, videos), custom)
  fs.writeFileSync(config, '{"folder":"relative/not-allowed"}')
  assert.equal(readRecordingFolderPreference(config, videos), defaultRecordingFolder(videos))
  fs.writeFileSync(config, 'not json')
  assert.equal(readRecordingFolderPreference(config, videos), defaultRecordingFolder(videos))
})