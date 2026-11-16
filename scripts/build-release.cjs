const { build } = require('electron-builder')

// Targets from CLI: --dir for an unpacked build, --win nsis / --win portable / --win nsis,portable
// --out <dir> overrides the output directory (useful when the default one is locked by a running instance)
const dir = process.argv.includes('--dir')
const winIndex = process.argv.indexOf('--win')
const outIndex = process.argv.indexOf('--out')
const winTargets = winIndex >= 0 && process.argv[winIndex + 1] ? process.argv[winIndex + 1].split(',') : ['portable']
const config = dir ? { dir: true } : { win: winTargets, x64: true }
if (outIndex >= 0 && process.argv[outIndex + 1]) config.config = { directories: { output: process.argv[outIndex + 1] } }
build(config)
  .then((artifacts) => {
    for (const artifact of artifacts) console.log(`Release artifact: ${artifact}`)
  })
  .catch((error) => {
    console.error(error?.stack ?? error)
    process.exitCode = 1
  })
