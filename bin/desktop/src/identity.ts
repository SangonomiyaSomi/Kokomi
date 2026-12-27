// Who this copy of the shell is, settled before anything else in the app runs (main.ts imports this first).
//
// Kokomi (心海) is a branded desktop build derived from OpenFish 0.7.4 (MITNC-1.0; upstream LICENSE is kept in
// ../LICENSE and is NOT modified). Upstream OpenFish uses the name "OpenFish", the app id app.openfish.desktop and
// %APPDATA%\OpenFish / ~/.openfish. This build must never touch those: it uses its own name, app id, user data folder
// and data home so a real OpenFish (or the user's Edge / other desktop apps) is never polluted.
//
// Identity of the installed layout (all of it is resolved at runtime from where this executable lives; no mock
// environment variables and no absolute build paths are baked into the bundle):
//   <repo>/bin/kokomi-home       official Kokomi data (OPENFISH_HOME); real config.json
//   <repo>/bin/kokomi-workspace  her working folder (OPENFISH_WORKSPACE default)
//   <repo>/bin/desktop-shell/    shell runtime: user-data/ (Electron userData: cookies,
//                                                         localStorage, Cache, logs, Crashpad, shell-state.json, lock)
//                                                         runtime/ (tts.pid, tts.ready), logs/ (tts.*.log)
//
// Resolution order for HOME: OPENFISH_HOME (set by the launcher or the user; tests always isolate with it) -> portable
// pointer file (kokomi-home.txt / data-dir.txt next to the exe or in resources; packaged builds only) -> packaged builds:
// %USERPROFILE%\.kokomi (os.homedir()) — never data next to the installation directory -> dev checkout: bin/kokomi-home.
// It never falls back to upstream ~/.openfish. The default per-user layout is:
//   %USERPROFILE%\.kokomi\            config.json, databases, caches, logs/, runtime/, shell-data/
//   %USERPROFILE%\.kokomi\workspace\  her working folder
//   %USERPROFILE%\.kokomi\tts\        user-supplied local TTS model files (four weight groups + reference voice)
//   %USERPROFILE%\.kokomi\tts\output\ synthesized speech cache (tts_server.py --out)
// Resolution order for shell data: OPENFISH_SHELL_DATA (test runs only) -> OPENFISH_USER_DATA -> desktop-shell/user-data
// (dev checkout) -> <HOME>/shell-data (packaged builds: %USERPROFILE%\.kokomi\shell-data).
//
// A test run (OPENFISH_SHELL_DATA set, or a packaged build whose product name is not "Kokomi") gets its own app id,
// shows no system notifications and never changes "open at login". The name stays Kokomi.
import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

if (process.platform !== 'win32') process.umask(0o077)

/** Product name shown everywhere in the shell (window, tray, menus, about). */
export const APP_NAME = 'Kokomi'

const builtAs = app.getName() // package.json productName, before setName
const shellData = process.env.OPENFISH_SHELL_DATA?.trim() || ''

// ---------- locate the Kokomi checkout this executable belongs to ----------
// Packaged: <repo>/release/win-unpacked/Kokomi.exe   (resources/ = app.asar)
// Dev:      <repo>/bin/desktop/node_modules/electron/dist/electron.exe (app path = desktop/)
// Walk up from every anchor and look for bin/kokomi-home.
function findProjectRoot(): string | undefined {
  const starts = [dirname(app.getPath('exe')), app.getAppPath(), __dirname, process.cwd()]
  for (const start of starts) {
    let dir = resolve(start)
    for (let i = 0; i < 14; i++) {
      if (existsSync(join(dir, 'bin', 'kokomi-home'))) return dir
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return undefined
}
const projectRoot = findProjectRoot()
export const PROJECT_ROOT = projectRoot ?? ''
export const PROJECT_DIR = projectRoot ? join(projectRoot, 'bin') : ''
export const KOKOMI_HOME = PROJECT_DIR ? join(PROJECT_DIR, 'kokomi-home') : ''
export const KOKOMI_WORKSPACE = PROJECT_DIR ? join(PROJECT_DIR, 'kokomi-workspace') : ''
export const SHELL_DIR = PROJECT_DIR ? join(PROJECT_DIR, 'desktop-shell') : ''
/** Packaged, double-clickable desktop program (built by `npm run dist:win` in bin/desktop). */
export const KOKOMI_EXE = projectRoot ? join(projectRoot, 'release', 'win-unpacked', 'Kokomi.exe') : ''

// ---------- test builds ----------
// A test run is one started by tests (OPENFISH_SHELL_DATA set) or a packaged build whose product name is not Kokomi.
const testBuild = app.isPackaged && builtAs !== APP_NAME
export const testRun = !!shellData || testBuild
export const APP_ID = testRun ? 'app.kokomi.test' : 'app.kokomi.desktop'

if (testBuild && !(shellData && process.env.OPENFISH_HOME)) {
  process.stderr.write(`${builtAs} 不是 Kokomi 正式构建，只能由测试脚本带着自己的 OPENFISH_HOME 和 OPENFISH_SHELL_DATA 启动\n`) // i18n-ok: stderr
  process.exit(3) // at once: nothing below may run
}

function expandPath(raw: string, baseDir?: string): string {
  const s = raw.replace(/^\uFEFF/, '').trim().replace(/^(['"])(.*)\1$/, '$2').trim()
  if (s === '~') return homedir()
  if (/^~[/\\]/.test(s)) return join(homedir(), s.slice(2))
  return baseDir && !isAbsolute(s) ? resolve(baseDir, s) : resolve(s)
}

function readHomePointer(): string | undefined {
  if (!app.isPackaged) return undefined
  const dirs = [...new Set([dirname(app.getPath('exe')), process.resourcesPath].filter(Boolean))]
  for (const dir of dirs) {
    for (const file of ['kokomi-home.txt', 'data-dir.txt']) {
      const full = join(dir, file)
      if (!existsSync(full)) continue
      try {
        const lines = readFileSync(full, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
        const line = lines.map((l) => l.trim()).find((l) => l && !l.startsWith('#'))
        if (line) return expandPath(line, dir)
      } catch {}
    }
  }
  return undefined
}

/** Upstream default. Only used to compare; Kokomi never falls back to it. */
const DEFAULT_UPSTREAM_HOME = join(homedir(), '.openfish')
const envHome = process.env.OPENFISH_HOME?.trim()
const pointerHome = !envHome && !testBuild ? readHomePointer() : undefined
/** New default per-user data folder: %USERPROFILE%\.kokomi (resolved through os.homedir(); no hard-coded user name). */
export const DEFAULT_KOKOMI_HOME = join(homedir(), '.kokomi')
/** Official Kokomi data folder (config.json, databases, voice cache, TTS, workspace...). Packaged builds never use data next to the install dir. */
const devHome = !app.isPackaged && KOKOMI_HOME ? KOKOMI_HOME : ''
export const HOME = envHome ? expandPath(envHome) : (pointerHome ?? (devHome || DEFAULT_KOKOMI_HOME))
export const customHome = resolve(HOME).toLowerCase() !== resolve(DEFAULT_UPSTREAM_HOME).toLowerCase()
const homeIsOfficial = !!KOKOMI_HOME && resolve(HOME).toLowerCase() === resolve(KOKOMI_HOME).toLowerCase()
/** Her working folder: kokomi-workspace for the official home; tests get their own folder next to theirs. */
export const DEFAULT_WORKSPACE = process.env.OPENFISH_WORKSPACE?.trim()
  ? expandPath(process.env.OPENFISH_WORKSPACE)
  : homeIsOfficial
    ? KOKOMI_WORKSPACE
    : join(HOME, 'workspace')

// ---------- local TTS (bundled slim framework + user model files) ----------
// 心海的本机语音由两部分组成：
//   · 推理框架（随主程序内置，不含权重）：便携 Python 运行时 + GPT-SoVITS 推理代码 + 文本前端资源
//       packaged: <resources>/tts/（electron-builder extraResources from bin/tts-framework）
//       dev:      <repo>/bin/tts-framework/
//   · 用户模型文件（放在数据目录，由用户自行放入）：
//       %USERPROFILE%\.kokomi\tts\GPT_SoVITS\pretrained_models\s1v3.ckpt
//       %USERPROFILE%\.kokomi\tts\GPT_SoVITS\pretrained_models\gsv-v5-pretrained\s2Gv5turbo.pth
//       %USERPROFILE%\.kokomi\tts\GPT_SoVITS\pretrained_models\chinese-roberta-wwm-ext-large\
//       %USERPROFILE%\.kokomi\tts\GPT_SoVITS\pretrained_models\chinese-hubert-base\
//       %USERPROFILE%\.kokomi\tts\resources\voices\974e96f48b5147dd.wav / .json
// 环境变量（测试/高级用户）：KOKOMI_TTS_FRAMEWORK 覆盖框架目录；KOKOMI_TTS_MODELS（或旧名 KOKOMI_TTS_DIR）覆盖模型目录。
/** Synthesized speech / request log output: %USERPROFILE%\.kokomi\tts\output (tts_server.py --out). */
export const KOKOMI_TTS_OUT = join(HOME, 'tts', 'output')
const envTtsFramework = process.env.KOKOMI_TTS_FRAMEWORK?.trim()
const packagedTtsFramework = app.isPackaged ? join(process.resourcesPath, 'tts') : ''
const devTtsFramework = PROJECT_DIR ? join(PROJECT_DIR, 'tts-framework') : ''
/** 内置精简推理框架目录：KOKOMI_TTS_FRAMEWORK（测试）-> 打包版 resources/tts -> 开发检出 bin/tts-framework。 */
export const TTS_FRAMEWORK = envTtsFramework ? expandPath(envTtsFramework) : app.isPackaged ? packagedTtsFramework : devTtsFramework
export const TTS_RUNTIME = TTS_FRAMEWORK ? join(TTS_FRAMEWORK, 'runtime', 'python.exe') : ''
export const TTS_SCRIPT = TTS_FRAMEWORK ? join(TTS_FRAMEWORK, 'tts_server.py') : ''
/** 用户模型目录（四组权重 + 参考音色）：KOKOMI_TTS_MODELS / KOKOMI_TTS_DIR（测试）-> %USERPROFILE%\.kokomi\tts。 */
const envTtsModels = (process.env.KOKOMI_TTS_MODELS?.trim() || process.env.KOKOMI_TTS_DIR?.trim() || '')
export const TTS_MODELS_DIR = envTtsModels ? expandPath(envTtsModels) : join(HOME, 'tts')

// ---------- Electron userData (our own directory; never upstream OpenFish or Edge) ----------
const envUserData = process.env.OPENFISH_USER_DATA?.trim()
const userDataDir = shellData || (envUserData ? expandPath(envUserData) : SHELL_DIR ? join(SHELL_DIR, 'user-data') : join(HOME, 'shell-data'))

app.setName(APP_NAME)
if (process.platform === 'win32') app.setAppUserModelId(APP_ID)
if (userDataDir) {
  for (const d of ['logs', 'Crashpad']) mkdirSync(join(userDataDir, d), { recursive: true, mode: 0o700 }) // setPath wants folders that exist
  app.setPath('userData', userDataDir)
  app.setPath('sessionData', userDataDir)
  app.setPath('logs', join(userDataDir, 'logs'))
  app.setPath('crashDumps', join(userDataDir, 'Crashpad'))
}

export const USER_DATA = userDataDir || app.getPath('userData')
