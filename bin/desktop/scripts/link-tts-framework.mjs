// Optional local voice runtime: if bin/tts-framework exists (generated from tools/voice/build_framework.py),
// link it into release/win-unpacked/resources/tts after electron-builder. When the runtime is absent, skip it:
// the published installer contains only the desktop application and text features remain available.
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const desktopDir = resolve(here, '..')
const repoDir = resolve(desktopDir, '..', '..')
const src = resolve(desktopDir, '..', 'tts-framework')
const dst = resolve(repoDir, 'release', 'win-unpacked', 'resources', 'tts')
const expectedDst = resolve(repoDir, 'release', 'win-unpacked', 'resources', 'tts')
if (dst !== expectedDst || !dst.startsWith(resolve(repoDir, 'release') + sep)) {
  console.error('[link-tts-framework] refusing unexpected destination: ' + dst)
  process.exit(1)
}
if (!existsSync(join(src, 'tts_server.py')) || !existsSync(join(src, 'runtime', 'python.exe'))) {
  console.log('[link-tts-framework] local voice runtime not present (bin/tts-framework); skipping. Text features still work.')
  process.exit(0)
}

rmSync(dst, { recursive: true, force: true })
mkdirSync(dst, { recursive: true })

let linked = 0
let copied = 0
let skipped = 0
let bytes = 0
function walk(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const from = join(dir, ent.name)
    if (ent.isDirectory()) {
      if (ent.name === '__pycache__') { skipped++; continue }
      mkdirSync(join(dst, relative(src, from)), { recursive: true })
      walk(from)
    } else if (ent.isFile()) {
      if (ent.name.endsWith('.pyc')) { skipped++; continue }
      const to = join(dst, relative(src, from))
      mkdirSync(dirname(to), { recursive: true })
      try { linkSync(from, to); linked++ } catch { copyFileSync(from, to); copied++ }
      bytes += statSync(from).size
    }
  }
}
walk(src)
console.log(`[link-tts-framework] ${dst} <- ${src}: linked=${linked} copied=${copied} skipped=${skipped} bytes=${bytes}`)
