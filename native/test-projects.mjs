import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { readObsAssets, saveProjectText } from './projects.mjs'

const root = await mkdtemp(path.join(os.tmpdir(), 'syrudas-project-test-'))
try {
  await mkdir(path.join(root, 'assets'))
  await writeFile(path.join(root, 'assets', 'logo.png'), Buffer.from('image'))
  const assets = await readObsAssets(path.join(root, 'collection.json'), { sources: [{ settings: { file: 'assets/logo.png' } }, { settings: { file: '../outside.png' } }] })
  assert.match(assets['assets/logo.png'].data, /^data:image\/png;base64,/)
  assert.equal(assets['../outside.png'], undefined)
  await assert.rejects(() => saveProjectText(path.join(root, 'invalid.json'), 'not json'))
  console.log(JSON.stringify({ assetEmbedding: true, pathTraversalRejected: true, projectValidation: true }))
} finally { await rm(root, { recursive: true, force: true }) }
