// v10 (2026-12-28): link bin/tts-framework into release/win-unpacked/resources/tts after an electron-builder --dir run.
//
// Why: the NSIS single-file installer cannot exceed 2 GB, so the ~9 GB TTS runtime is no longer embedded into the
// installer (win.extraResources was removed). Instead it ships as split 7z volumes next to the installer
// (Kokomi-TTS-runtime.7z.001/.002) and installer.nsh extracts them to <installdir>\resources\tts.
// The plain directory build (release/win-unpacked/Kokomi.exe) still carries the runtime; linking (same volume) is
// instant and uses no extra disk space. Falls back to copying if hard links are not available.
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
  console.error('[link-tts-framework] missing framework sources at ' + src + ' (run: python tools/voice/build_framework.py)')
  process.exit(1)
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
