// Kokomi desktop shell (心海桌面端，衍生自 OpenFish 0.7.4，MITNC-1.0): starts the chat server in a utility process,
// starts the local TTS as a hidden child process, shows the web UI in her own Electron window, keeps her alive in the
// system tray, shows system notifications and gives her her own browser window.
import {
  APP_ID, APP_NAME, DEFAULT_WORKSPACE, HOME, KOKOMI_EXE, KOKOMI_TTS_OUT, PROJECT_ROOT, SHELL_DIR, TTS_FRAMEWORK, TTS_MODELS_DIR, TTS_RUNTIME, TTS_SCRIPT, USER_DATA, customHome, testRun,
} from './identity.ts' // first: name, app id and folders are settled before anything else runs
import {
  app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, nativeImage, nativeTheme, screen, session, shell, utilityProcess,
  type MenuItemConstructorOptions, type UtilityProcess, type WebContents,
} from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Activity } from '../../src/types.ts'
import { createBrowserDriver, type BrowserDriver } from './browser-driver.ts'
import { serveShellPages, SHELL_SCHEME, shellPageUrl } from './shell-pages.ts'
import { SERVER_VERSION } from '../../src/core/version.ts'
import { setLang, t as translate } from '../../src/i18n/index.ts'
import { migrateConfig } from '../../src/core/config.ts'
import type { ShellEvent, ShellInfo, ShellPet, ShellRoom } from './shell-types.ts'

// ---------- Chromium 命令行开关（必须在 app ready 之前设置） ----------
// 第五轮：主界面加载后，前端会用 new Audio().play() 自动播放按本地时间选出的心海问候原声，没有用户手势。
// 这里只放开 Chromium 的自动播放策略（autoplay-policy），不改任何权限处理器、CSP 或其它安全设置。
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
// 第八轮 r8-waterthread-5 启动保活（2026-12-27）：启动星轨与整星 0.5s 绽放必须在没有调试端口的普通实例里也逐帧显示。
// 带 --remote-debugging-port 并用 CDP 录屏/验收时，Chromium 会被强制持续出帧；普通窗口一旦失焦、被其它窗口遮挡或处于后台，
// 页面 rAF 与计时器会被节流，动画会卡住或直接跳完——这就是“录屏实例正常、普通实例看不到渐显”的原因。
// 以下开关配合 createWindow() 的 backgroundThrottling:false，让启动页在后台/被遮挡时仍按真实时钟持续绘制。
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')

const mac = process.platform === 'darwin'
const win32 = process.platform === 'win32'
const linux = process.platform === 'linux'
const wayland = linux && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY)
const OUT = __dirname
const ASSETS = join(OUT, 'assets')
const BG: Record<string, string> = { light: '#ffffff', dark: '#171717', navy: '#071330' }
// Windows: the main window is completely frameless (frame:false). The 32px title strip AND the minimize / maximize /
// close buttons are drawn by preload.ts (#openfish-titlebar + #openfish-titlebar-controls) in the page's own theme
// colours; no titleBarOverlay / native caption buttons are used, so no Windows theme-coloured button patch appears.

// name, Windows app id (notifications and the taskbar belong to the Start menu shortcut the installer made, same id as
// build.appId) and folders: src/identity.ts; a test run gets its own.
/** Whether system notifications may be shown: never in a test run (see identity.ts: on Windows the first one would rewrite
 * the Start menu shortcut of an OpenFish installed on the same computer). */
const notifyOk = () => !testRun && Notification.isSupported()

// ---------- small helpers ----------
/** 心海品牌：上游 i18n 文案里出现的 OpenFish 在桌面壳中一律显示为 Kokomi（不改上游 i18n 源文件）。 */
function t(key: string, vars?: Record<string, string | number>): string {
  return translate(key, vars).split('OpenFish').join(APP_NAME)
}

mkdirSync(join(HOME, 'logs'), { recursive: true })
function log(msg: string, extra?: unknown) {
  let line = `${new Date().toISOString()} [desktop] ${msg}`
  if (extra !== undefined) line += ' ' + (extra instanceof Error ? (extra.stack ?? extra.message) : typeof extra === 'string' ? extra : JSON.stringify(extra))
  try {
    appendFileSync(join(HOME, 'logs', 'desktop.log'), line.replace(/\b(sk-[A-Za-z0-9_-]{6,}|Bearer\s+\S+)/g, '[已隐藏]') + '\n') // i18n-ok: log file
  } catch {}
}

interface ShellState {
  bounds?: { x: number; y: number; width: number; height: number }
  maximized?: boolean
  theme?: string // resolved theme the page showed last: light | dark | navy
  themePref?: string | null // the page's own choice; 'system' or null means follow the OS
  proactiveBefore?: Record<string, string> // each pet's level before the tray paused them all
  proactivePaused?: boolean
  trayHintShown?: boolean
}
const stateFile = () => join(app.getPath('userData'), 'shell-state.json')
let state: ShellState = {}
function loadState() {
  try {
    state = JSON.parse(readFileSync(stateFile(), 'utf8'))
  } catch {}
}
let saveTimer: NodeJS.Timeout | undefined
function saveState(now = false) {
  clearTimeout(saveTimer)
  const write = () => {
    try {
      mkdirSync(app.getPath('userData'), { recursive: true })
      writeFileSync(stateFile(), JSON.stringify(state, null, 2))
    } catch (e) {
      log('保存窗口状态失败', e)
    }
  }
  if (now) write()
  else saveTimer = setTimeout(write, 400)
}
const themeNow = () =>
  !state.themePref || state.themePref === 'system' || !state.theme ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : state.theme
const bgNow = () => BG[themeNow()] ?? BG.light
/** Windows keeps 「开机时自动打开」 under the exe path plus its arguments: ask with the same ones it was set with. */
const LOGIN_ARGS = win32 ? ['--hidden'] : undefined
const linuxAutostartPath = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart', 'kokomi.desktop')
/**
 * 开机自启永远指向真正的 Kokomi 桌面程序：打包后是 process.execPath（…\release\win-unpacked\Kokomi.exe）；
 * 开发运行（node_modules\electron\dist\electron.exe）绝不写入系统启动项 —— 只有已打包好的 Kokomi.exe 才会被写入。
 */
function loginExePath(): string | undefined {
  if (!win32) return undefined
  if (app.isPackaged) return process.execPath
  return KOKOMI_EXE && existsSync(KOKOMI_EXE) ? KOKOMI_EXE : undefined
}
function openAtLoginNow(): boolean {
  if (testRun) return false
  if (linux) {
    if (!app.isPackaged) return false
    const p = linuxAutostartPath()
    if (!existsSync(p)) return false
    try {
      return !/^\s*Hidden\s*=\s*true\s*$/mi.test(readFileSync(p, 'utf8'))
    } catch {
      return false
    }
  }
  if (win32) {
    const path = loginExePath()
    if (!path) return false
    try {
      return app.getLoginItemSettings({ path, args: LOGIN_ARGS }).openAtLogin
    } catch {
      return false
    }
  }
  return app.getLoginItemSettings(LOGIN_ARGS ? { args: LOGIN_ARGS } : undefined).openAtLogin
}

// ---------- single instance ----------
// `OpenFish --quit` asks the running copy to quit the normal way (Windows has no SIGTERM for that; tests and scripts use it).
const quitRunning = process.argv.includes('--quit')
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else if (quitRunning) {
  app.exit(0) // nothing was running
} else {
  app.on('second-instance', (_e, argv) => (argv.includes('--quit') ? app.quit() : showWindow()))
  void app.whenReady().then(boot)
}

let win: BrowserWindow | null = null
let tray: Tray | null = null
let child: UtilityProcess | null = null
let serverUrl = ''
let attached = false // showing another running OpenFish (same data folder) instead of our own server
let quitting = false
let childGone = true
let restarts = 0
let info: Partial<ShellInfo> = {}
let pets: ShellPet[] = []
let rooms: ShellRoom[] = []
let windowPet = '' // the pet using her browser window
let browserSound = false // persisted computer.browserSound setting
let browserHidden = false // persisted computer.browserHidden setting
const petOf = (id: string) => pets.find((p) => p.id === id)
const petName = (id?: string) => (id && petOf(id)?.name) || info.mainName || t('心海')
let driver: BrowserDriver
const startHidden = process.argv.includes('--hidden') || (mac && app.getLoginItemSettings().wasOpenedAtLogin)

// ---------- local TTS on 127.0.0.1:9881 ----------
// 心海的声音由主程序内置的精简推理框架（resources/tts，开发检出 bin/tts-framework）里的 tts_server.py 提供；
// 模型文件（四组权重 + 参考音色）由用户放入数据目录的 tts 文件夹（TTS_MODELS_DIR）。桌面壳与聊天后端并行地把它
// 作为隐藏子进程启动（windowsHide：没有控制台黑框），模型首次加载约 10–20 秒。
// 第五轮起，本地 TTS 不再拖住启动切换：窗口何时从星轨动画切到主页面只由启动动画的总时长决定（见下方 LOADING_*）。
// 如果切入主页面时 TTS 还没有结论，则先进入主界面并记 ttsReloadPending；等 TTS 真正就绪时只向页面派发 window 事件
// 'kokomi:tts-ready'（前端收到后重新读取语音状态），绝不整页 reload —— 整页刷新会打断已经开始的问候原声。
// 彻底退出时结束它：只按本项目的子进程 PID / 命令行路径匹配（内置框架的 tts_server.py + 本实例的 --out + --port 9881）。
const TTS_URL = 'http://127.0.0.1:9881'
const TTS_PORT = 9881

// ---------- 启动星轨动画 → 主界面：由动画总时长主导（第五轮） ----------
// LOADING_TOTAL_MS 必须与 src/loading.html 的 TOTAL（html[data-splash-total-ms]）完全一致；scripts/build.mjs 构建时会校验。
// 时序（r8-waterthread-6，2026-12-27）：中心星开场渐亮 400 ms → 命之座点亮间隔 1900 ms（内左 1900 / 顶部 3800 / 右中 5700 / 底部 7600 / 最左 9500）→ 第 6 个 9500 ms 开始点亮、每颗 500 ms 绽放至 10000 ms 完全点亮（六颗全亮）→ 收束 700 ms → 10700 ms 动画完成。总时长不变。
// 主进程拿到 loading.html 上报的动画时钟起点（Date.now() 毫秒）后，在「起点 + LOADING_TOTAL_MS + LOADING_REVEAL_LEAD_MS」
// 调用 showApp()：只比动画时钟终点晚 30 ms 余量（保证全亮收束的最后一帧已绘制，绝不提前切走）；全亮到切入约 300 + 30 ms。
const LOADING_TOTAL_MS = 10_700
const LOADING_REVEAL_LEAD_MS = 30
// 异常回退（没收到页面上报的时钟）：以 loading 文档 did-finish-load 的时刻 + 60 ms 作为保守起点，再加总时长。
// 这个起点只会晚于页面脚本真正开始的时间，所以回退路径也只会晚切、不会早切。
const LOADING_CLOCK_FALLBACK_MS = 60
// 切入正式主页面时附带的显式交接信号（URL hash，不污染后端查询参数）：
// bin/web 的前端检测到 location.hash === '#kokomi-shell' 时不重播 React 星轨，boot 完成立即挂载主界面并触发问候。
const SHELL_HANDOFF_HASH = '#kokomi-shell'
const RUNTIME_DIR = join(SHELL_DIR || HOME, 'runtime')
const SHELL_LOGS = join(SHELL_DIR || HOME, 'logs')
let ttsChild: ChildProcess | null = null
let ttsReady = false
let ttsSettled = false // ready or definitely unavailable; false while still starting
let ttsReloadPending = false // 切入主页面时 TTS 还没结论：就绪后只通知页面刷新语音状态（不整页刷新）
let pageShown = false // 仅当真正切到主页面后为 true

// 启动动画的切换状态：loadingEpoch 每次 showLoading 递增；旧的定时器/回调看到代数不符就自动作废。
let loadingEpoch = 0
let loadingIsError = false // 当前 loading 页带 ?error（错误卡片，不播动画、不计时）
let loadingLoadFailed = false // 当前 loading 文档加载失败（没有动画可等）
let splashClockAt: number | null = null // loading.html 上报的动画时钟起点（Date.now() 毫秒）
let loadingLoadedAt: number | null = null // loading.html did-finish-load 的 Date.now()：没收到页面时钟时的保守回退起点
let revealEpoch = -1 // 已经为哪一轮 loading 安排过切换（防止 ready 重发/重连造成多定时器、多次 showApp）
let revealTimer: NodeJS.Timeout | undefined

function onTtsReady() {
  if (ttsReady) return
  ttsReady = true
  ttsSettled = true
  if (ttsReloadPending) {
    // 页面在 TTS 之前已经显示了：不再整页 reload（会打断前端的原声问候），改为向页面派发事件，
    // 前端监听 'kokomi:tts-ready' 后重新请求 /api/voice/settings（后端实时探测 TTS /health）。
    ttsReloadPending = false
    if (win && !win.isDestroyed() && pageShown) {
      if (isAppUrl(win.webContents.getURL())) {
        log('TTS 已就绪，通知页面刷新语音状态')
        win.webContents.executeJavaScript("window.dispatchEvent(new CustomEvent('kokomi:tts-ready')); true").catch((e: unknown) => log('通知页面 TTS 就绪失败', e))
      } else {
        // 恰好还在导航到主页面的路上：新页面加载时 TTS 已可用，本来就会读到可用状态，不需要也不应该刷新。
        log('TTS 已就绪（主页面正在载入：页面加载后会读到语音可用，无需额外通知）')
      }
    }
  }
  writeDiag()
}
function onTtsUnavailable(reason: string) {
  if (ttsReady) return
  ttsSettled = true
  log('TTS 不可用：' + reason + '（文字聊天照常）')
  writeDiag()
}
/** 与后端 voiceStatus() 相同的判据：GET /health 必须是 ok:true 且 synthetic:true。 */
async function ttsHealth(timeoutMs = 1500): Promise<{ ok: boolean; model: string | null }> {
  try {
    const r = await fetch(`${TTS_URL}/health`, { signal: AbortSignal.timeout(timeoutMs) })
    if (!r.ok) return { ok: false, model: null }
    const j = (await r.json()) as { ok?: boolean; synthetic?: boolean; model?: string }
    return { ok: j.ok === true && j.synthetic === true, model: typeof j.model === 'string' ? j.model : null }
  } catch {
    return { ok: false, model: null }
  }
}
/** 仅当 URL 是 http(s) 且与当前本地后端同源（即正式主页面）时返回 true。 */
function isAppUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    return !!serverUrl && u.origin === new URL(serverUrl).origin
  } catch {
    return false
  }
}
function clearRevealTimer() {
  if (revealTimer) {
    clearTimeout(revealTimer)
    revealTimer = undefined
  }
}
/**
 * 这一次启动的切入时刻（Date.now() 毫秒）。
 * - 正常路径：loading.html 上报的动画时钟起点 + LOADING_TOTAL_MS + LOADING_REVEAL_LEAD_MS（与动画精确对齐）。
 * - 回退路径（没收到页面上报）：did-finish-load 时刻 + LOADING_CLOCK_FALLBACK_MS + LOADING_TOTAL_MS（只会晚切）。
 * - 错误页/加载失败：返回 null（没有动画可等，后端就绪即可直接进入）。
 * - 两者都还没有：返回 null，表示时钟尚未到，继续等上报或 did-finish-load。
 */
function revealTargetAt(): number | null {
  if (loadingIsError || loadingLoadFailed) return null
  if (splashClockAt !== null) return splashClockAt + LOADING_TOTAL_MS + LOADING_REVEAL_LEAD_MS
  if (loadingLoadedAt !== null) return loadingLoadedAt + LOADING_CLOCK_FALLBACK_MS + LOADING_TOTAL_MS
  return null
}
/** （重新）把切换定时器对准当前目标时刻：同一代 loading 只保留一个定时器；重复调用不会累计推迟。 */
function armReveal(epoch: number) {
  if (quitting || pageShown || revealEpoch !== epoch || loadingEpoch !== epoch) return
  clearRevealTimer()
  const target = revealTargetAt()
  if (target === null) return
  revealTimer = setTimeout(() => {
    revealTimer = undefined
    revealAt(epoch)
  }, Math.max(0, target - Date.now()))
}
/** 到点（或没有动画可等）：按当时的 TTS 状态决定是否记 pending，然后立即切到主页面；不再等 TTS。 */
function revealAt(epoch: number) {
  if (quitting || pageShown || revealEpoch !== epoch || loadingEpoch !== epoch) return
  // 第三轮：旧自绘 loading.html 不再用于普通启动（blank 页没有动画时钟）。服务一就绪立即切到主页面，
  // 由主页面同一个 React <ConstellationSplash /> 从挂载时刻开播约 10.7s 星轨；这里绝不等待 revealTargetAt()。
  if (!ttsSettled && !attached) {
    // TTS 到动画终点还没结论：先进入主界面，稍后就绪只派发 kokomi:tts-ready 事件（不整页刷新）。
    ttsReloadPending = true
    log('启动动画已到终点，TTS 还没结论：先进入主界面，它就绪后只通知页面刷新语音状态（不再整页刷新）')
  } else if (ttsReady) {
    log('启动动画已到终点，切入主界面（TTS 已就绪）')
  } else {
    log('启动动画已到终点，切入主界面（TTS 不可用或来自已运行实例；文字聊天照常）')
  }
  revealEpoch = -1
  clearRevealTimer()
  pageShown = true
  showApp()
}
/**
 * 后端已就绪（或 attached 到另一个同版本实例）时调用：安排在主界面的切入时刻切换。
 * 切换时刻只由启动动画决定：ready 早于动画完成 → 等到动画终点；ready 晚于动画终点 → 立即切入。
 * TTS 不再拖住切换：若到点时它还没结论，只记 ttsReloadPending；稍后就绪时派发事件。
 * 幂等：ready 重发/重连时，同一代 loading 只安排一次（revealEpoch），不会产生多定时器或多次 showApp。
 */
function revealWhenVoiceSettled() {
  if (quitting || pageShown) return
  const epoch = loadingEpoch
  if (revealEpoch === epoch) return // 已经安排（或正在等时钟）：TTS 晚一点就绪不改变切换时刻
  if (revealEpoch !== -1) clearRevealTimer()
  revealEpoch = epoch
  // 第三轮：普通启动不再使用旧自绘 loading.html 的交接计时；服务一就绪就切到正式主页面，
  // 由主页面里同一个 React <ConstellationSplash /> 从挂载时刻播放约 10.7s 星轨（App.tsx 自己计时后进入主界面/首次引导）。
  log('服务已就绪：直接切入主页面，由 React 星轨播放启动动画（不等旧 loading 时钟，不等 TTS）')
  revealAt(epoch)
}
/** loading.html 的 did-finish-load：记下保守回退起点；已收到页面时钟时仍以页面时钟为准。 */
function onLoadingFinished() {
  if (loadingIsError || loadingLoadFailed) return
  loadingLoadedAt = Date.now()
  if (splashClockAt === null) log('启动页加载完成（尚未收到页面时钟：暂以完成时刻 + 60 ms 作为回退起点）')
  if (revealEpoch === loadingEpoch && !pageShown) armReveal(loadingEpoch)
}
/** loading 页主文档加载失败：没有动画可等；若后端已就绪则立即切主界面，否则等 ready 后立即切。 */
function onLoadingFailed() {
  if (loadingIsError) return
  loadingLoadFailed = true
  clearRevealTimer()
  log('启动页加载失败：不再等待动画，服务就绪后立即进入主界面')
  if (revealEpoch === loadingEpoch && !pageShown) revealAt(loadingEpoch)
}
/**
 * 列出命令行确实是心海本地 TTS 的 python 进程：本程序内置框架的 tts_server.py + --port 9881 +
 * --out 指向本实例数据目录的 tts\output。只匹配本项目路径，不会碰其它项目或其它数据目录的测试 TTS。
 */
function findProjectTtsPids(): Promise<number[]> {
  if (!win32 || !TTS_SCRIPT || !KOKOMI_TTS_OUT) return Promise.resolve([])
  const needle = TTS_SCRIPT
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '$needle=$env:KOKOMI_TTS_NEEDLE',
    '$outNeedle=$env:KOKOMI_TTS_OUT_NEEDLE',
    '$ids=@()',
    "Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | ForEach-Object {",
    '  $c=[string]$_.CommandLine',
    "  if($c -and $outNeedle -and $c.IndexOf($needle,[System.StringComparison]::OrdinalIgnoreCase) -ge 0 -and $c.IndexOf($outNeedle,[System.StringComparison]::OrdinalIgnoreCase) -ge 0 -and $c -match '--port\\s+9881'){ $ids += [int]$_.ProcessId }",
    '}',
    "($ids -join ',')",
  ].join('\n')
  return new Promise((done) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      timeout: 8000, windowsHide: true, env: { ...process.env, KOKOMI_TTS_NEEDLE: needle, KOKOMI_TTS_OUT_NEEDLE: KOKOMI_TTS_OUT },
    }, (err, out) => {
      if (err) {
        log('查找本项目 TTS 进程失败：' + String((err as Error)?.message ?? err))
        return done([])
      }
      done(String(out ?? '').split(/[,\r\n]+/).map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid))
    })
  })
}
/** 结束一个进程及其子进程（Windows: taskkill /T /F，隐藏窗口）。 */
function taskkillTree(pid: number): Promise<void> {
  if (!win32) {
    try { process.kill(pid, 'SIGTERM') } catch {}
    return Promise.resolve()
  }
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
  return new Promise((done) => {
    execFile(exe, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 6000 }, (e) => {
      if (e) log(`taskkill ${pid} 失败：${String((e as Error)?.message ?? e)}`)
      done()
    })
  })
}
async function ensureTts() {
  try {
    mkdirSync(RUNTIME_DIR, { recursive: true })
    mkdirSync(SHELL_LOGS, { recursive: true })
  } catch {}
  // 已在 9881 运行（例如外部手动起的本项目 TTS）：直接复用；退出时仍会按命令行匹配停止它
  if ((await ttsHealth()).ok) {
    log(`本地 TTS 已经在运行（${TTS_URL}），直接使用`)
    onTtsReady()
    return
  }
  const runtime = TTS_RUNTIME
  const script = TTS_SCRIPT
  const outDir = KOKOMI_TTS_OUT
  if (!TTS_FRAMEWORK || !runtime || !script || !existsSync(runtime) || !existsSync(script)) {
    onTtsUnavailable(t('没有找到内置的本地 TTS 推理框架（应为 {dir} 下的 runtime/python.exe 与 tts_server.py；请重新安装 Kokomi）；文字聊天照常', { dir: TTS_FRAMEWORK || 'resources\\tts' }))
    return
  }
  // 模型由用户放入数据目录：四组权重 + 参考音色，缺任何一个都提前降级并明确告知缺什么、放到哪里。
  // 与 tools/voice/tts_server.py 的 model_candidates 保持一致：既支持规范嵌套结构
  // （GPT_SoVITS/pretrained_models/...、resources/voices/...），也支持直接平铺在 %USERPROFILE%\.kokomi\tts\ 根目录
  // （s1v3.ckpt、gsv-v5-pretrained/s2Gv5turbo.pth、chinese-roberta-wwm-ext-large、chinese-hubert-base、
  //  974e96f48b5147dd.wav/.json），两种结构可混用。
  const missingModels: string[] = []
  for (const [cands, kind, label] of [
    [['GPT_SoVITS/pretrained_models/s1v3.ckpt', 'pretrained_models/s1v3.ckpt', 's1v3.ckpt'], 'file', 's1v3.ckpt'],
    [['GPT_SoVITS/pretrained_models/gsv-v5-pretrained/s2Gv5turbo.pth', 'pretrained_models/gsv-v5-pretrained/s2Gv5turbo.pth', 'gsv-v5-pretrained/s2Gv5turbo.pth', 's2Gv5turbo.pth'], 'file', 's2Gv5turbo.pth'],
    [['GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large', 'pretrained_models/chinese-roberta-wwm-ext-large', 'chinese-roberta-wwm-ext-large'], 'dir', 'chinese-roberta-wwm-ext-large'],
    [['GPT_SoVITS/pretrained_models/chinese-hubert-base', 'pretrained_models/chinese-hubert-base', 'chinese-hubert-base'], 'dir', 'chinese-hubert-base'],
    [['resources/voices/974e96f48b5147dd.wav', 'voices/974e96f48b5147dd.wav', '974e96f48b5147dd.wav'], 'file', '974e96f48b5147dd.wav'],
    [['resources/voices/974e96f48b5147dd.json', 'voices/974e96f48b5147dd.json', '974e96f48b5147dd.json'], 'file', '974e96f48b5147dd.json'],
  ] as const) {
    let ok = false
    for (const rel of cands) {
      const p = join(TTS_MODELS_DIR, ...rel.split('/'))
      try {
        if (kind === 'dir' ? statSync(p).isDirectory() : statSync(p).isFile()) { ok = true; break }
      } catch {}
    }
    if (!ok) missingModels.push(label)
  }
  if (missingModels.length) {
    onTtsUnavailable(t('尚未安装本地语音模型：请把 TTS 模型文件放入 {dir}（可直接平铺放在该目录下，或按 GPT_SoVITS/pretrained_models 与 resources/voices 的层级；缺少：{missing}）；放好后重新打开 Kokomi 或点“刷新”。文字聊天照常', { dir: TTS_MODELS_DIR, missing: missingModels.join(t('、')) }))
    return
  }
  try { mkdirSync(outDir, { recursive: true }) } catch {}
  log(`正在后台启动本地 TTS（${TTS_URL}，框架 ${TTS_FRAMEWORK}，模型 ${TTS_MODELS_DIR}，输出 ${outDir}；模型首次加载约 10–20 秒）`)
  let outFd = -1
  let errFd = -1
  let child: ChildProcess
  try {
    outFd = openSync(join(SHELL_LOGS, 'tts.out.log'), 'a')
    errFd = openSync(join(SHELL_LOGS, 'tts.err.log'), 'a')
    child = spawn(runtime, ['-I', script, '--framework', TTS_FRAMEWORK, '--models-dir', TTS_MODELS_DIR, '--port', String(TTS_PORT), '--out', outDir], { cwd: TTS_FRAMEWORK, windowsHide: true, stdio: ['ignore', outFd, errFd] })
  } catch (e) {
    onTtsUnavailable(t('启动失败：{msg}', { msg: String((e as Error)?.message ?? e) }))
    return
  } finally {
    for (const fd of [outFd, errFd]) {
      if (fd >= 0) {
        try { closeSync(fd) } catch {}
      }
    }
  }
  ttsChild = child
  if (child.pid) {
    try { writeFileSync(join(RUNTIME_DIR, 'tts.pid'), String(child.pid)) } catch {}
    log(`本地 TTS 子进程已启动（PID ${child.pid}），等待就绪`)
  }
  child.once('error', (e) => {
    log('TTS 子进程错误：' + e.message)
    if (ttsChild === child) ttsChild = null
    onTtsUnavailable(e.message)
  })
  child.once('exit', (code, signal) => {
    log(`本地 TTS 子进程已退出（code ${code ?? '-'}，signal ${signal ?? '-'}）`)
    if (ttsChild === child) ttsChild = null
    try { rmSync(join(RUNTIME_DIR, 'tts.pid'), { force: true }) } catch {}
    if (!quitting) {
      ttsReady = false
      onTtsUnavailable(t('进程退出了'))
    }
  })
  const startedAt = Date.now()
  void (async () => {
    while (!quitting && ttsChild === child) {
      const h = await ttsHealth(1200)
      if (h.ok) {
        log(`本地 TTS 就绪（${Date.now() - startedAt} ms，模型 ${h.model ?? '?'}）`)
        try { writeFileSync(join(RUNTIME_DIR, 'tts.ready'), new Date().toISOString()) } catch {}
        onTtsReady()
        return
      }
      // 内置框架首次冷启动（9 GB 便携运行时首读 + 杀毒扫描）实测可到 ~85 秒；放宽到 240 秒，避免冷启动被过早放弃。
      if (Date.now() - startedAt > 240_000) {
        log('本地 TTS 240 秒内没有就绪，不再等待（页面稍后可手动重试）')
        return
      }
      await sleep(400)
    }
  })()
}
/** 彻底退出时停止 TTS：自己启动的子进程树 + 命令行匹配本项目 tts_server.py --port 9881 的遗留进程。 */
async function stopTts() {
  if (ttsChild && ttsChild.pid && ttsChild.exitCode === null && ttsChild.signalCode === null) {
    log(`停止本地 TTS（PID ${ttsChild.pid}）`)
    await taskkillTree(ttsChild.pid)
  }
  for (const p of await findProjectTtsPids()) {
    log(`停止本项目的 TTS 进程（PID ${p}）`)
    await taskkillTree(p)
  }
  ttsChild = null
  ttsReady = false
  try {
    rmSync(join(RUNTIME_DIR, 'tts.pid'), { force: true })
    rmSync(join(RUNTIME_DIR, 'tts.ready'), { force: true })
  } catch {}
}

// ---------- runtime diagnostics snapshot ----------
// desktop-shell/runtime/desktop-state.json：主进程在窗口显示/隐藏、托盘菜单更新、TTS 就绪、退出时刷新的一份只读快照
// （pid、路径、窗口是否可见、窗口标题、托盘菜单文字与勾选、开机自启实际状态）。不含任何凭证或对话内容。
let diagTimer: NodeJS.Timeout | undefined
function writeDiag() {
  if (!SHELL_DIR) return
  try {
    mkdirSync(RUNTIME_DIR, { recursive: true })
    const trayState = (globalThis as { __openfishTray?: { menu: string[]; checked: () => Record<string, boolean>; tooltip: string } }).__openfishTray
    const snapshot = {
      updatedAt: new Date().toISOString(), pid: process.pid, appName: APP_NAME, version: app.getVersion(), isPackaged: app.isPackaged,
      home: HOME, userData: USER_DATA, workspace: info.workspace || DEFAULT_WORKSPACE, exe: process.execPath, serverUrl, attached, quitting, childGone,
      childPid: child?.pid ?? null,
      window: win && !win.isDestroyed() ? { visible: win.isVisible(), minimized: win.isMinimized(), focused: win.isFocused(), title: win.getTitle() } : null,
      tray: { exists: !!tray, tooltip: trayTooltip, menu: trayState?.menu ?? [], checked: trayState?.checked?.() ?? {} },
      tts: { ready: ttsReady, settled: ttsSettled, pid: ttsChild?.pid ?? null, reloadPending: ttsReloadPending },
      login: { openAtLogin: openAtLoginNow(), exe: loginExePath() ?? null, args: LOGIN_ARGS ?? [] },
    }
    writeFileSync(join(RUNTIME_DIR, 'desktop-state.json'), JSON.stringify(snapshot, null, 2))
  } catch {}
}
function scheduleDiag() {
  clearTimeout(diagTimer)
  diagTimer = setTimeout(writeDiag, 120)
}

async function boot() {
  loadState()
  try {
    const cfg = migrateConfig(JSON.parse(readFileSync(join(HOME, 'config.json'), 'utf8')))
    setLang(cfg.ui?.language ?? 'system')
    browserSound = !!cfg.computer?.browserSound
    browserHidden = !!cfg.computer?.browserHidden
  } catch {
    setLang('system')
  }
  log(`启动 ${app.getVersion()}，数据在 ${HOME}，壳数据在 ${USER_DATA}`)
  log(`桌面壳身份：${APP_NAME}（appId ${APP_ID}，打包运行=${app.isPackaged}）；项目目录 ${PROJECT_ROOT || '(未定位)'}；TTS 输出 ${KOKOMI_TTS_OUT || '(默认)'}`)
  app.setAboutPanelOptions({ applicationName: APP_NAME, applicationVersion: app.getVersion(), copyright: 'Kokomi', credits: t('心海 · Kokomi · 桌面版') })
  // 只读诊断入口（自动化验收 / 排查用；不含任何凭证）
  Object.assign(globalThis, {
    __kokomiDesktop: {
      name: APP_NAME, version: app.getVersion(), home: HOME, userData: USER_DATA, shellDir: SHELL_DIR, projectRoot: PROJECT_ROOT,
      exe: () => process.execPath, packaged: () => app.isPackaged, server: () => serverUrl, attached: () => attached,
      childPid: () => child?.pid ?? null,
      tts: () => ({ ready: ttsReady, settled: ttsSettled, pid: ttsChild?.pid ?? null, reloadPending: ttsReloadPending }),
      login: () => ({ openAtLogin: openAtLoginNow(), exe: loginExePath() ?? null, args: LOGIN_ARGS ?? [] }),
      // 第五轮：启动星轨切换的只读诊断（验收/排查用；不含任何凭证）
      splash: () => ({
        totalMs: LOADING_TOTAL_MS, revealLeadMs: LOADING_REVEAL_LEAD_MS, clockFallbackMs: LOADING_CLOCK_FALLBACK_MS,
        handoffHash: SHELL_HANDOFF_HASH, clockStart: splashClockAt, loadedAt: loadingLoadedAt, revealAt: revealTargetAt(),
        loadingEpoch, revealEpoch, timerArmed: revealTimer !== undefined, pageShown, ttsReloadPending, appUrl: serverUrl ? appPageUrl() : '',
      }),
    },
  })
  lockDownSessions()
  serveShellPages(OUT)
  Menu.setApplicationMenu(buildMenu())
  driver = createBrowserDriver({
    assets: OUT,
    name: () => petName(windowPet),
    icon: win32 ? join(ASSETS, 'icon.ico') : mac ? undefined : join(ASSETS, 'icon.png'),
    defaultSound: () => browserSound,
    defaultHidden: () => browserHidden,
    log: (m, e) => log(m, e),
    onCommand: (cmd, id, value) => {
      if (cmd === 'stop') void call('stopActivity', id).catch((e) => log('停下活动失败', e))
      if (cmd === 'resume' && id) void call('resumeActivity', id).catch((e) => log('继续活动失败', e))
      if (cmd === 'sound' && typeof value === 'boolean') {
        browserSound = value
        void call('setBrowserSound', value).catch((e) => log('保存浏览器声音设置失败', e))
      }
    },
  })
  createWindow()
  createTray()
  // Another OpenFish on the same data: open it if it is this version, otherwise ask to close it (an old terminal copy
  // would show the old UI in this window) and try again.
  for (;;) {
    const other = await findOtherInstance(HOME)
    if (!other) break
    const version = other.port ? await serverVersion(other.port) : undefined
    const same = version === SERVER_VERSION
    log(`同一个数据文件夹已经有 Kokomi 在运行（pid ${other.pid ?? '?'}，端口 ${other.port ?? '?'}，版本 ${version ?? '旧'}，这里是 ${SERVER_VERSION}）`)
    const preset = process.env.OPENFISH_SHELL_DIALOG_ANSWER // automated tests answer without a modal box
    if (preset) await sleep(1500)
    const { response } = preset
      ? { response: Number(preset) }
      : await dialog.showMessageBox({
          type: same ? 'info' : 'warning',
          message: same ? t('她已经在别的地方醒着了') : t('她还在另一个版本的 Kokomi 里'),
          detail: same
            ? t('同一份数据（{home}）已经有一个 Kokomi 在运行，可能是你用终端或者另一个窗口打开的。\n\n同时开两个会把她的记忆搞乱，所以这里不会再启动一个。要直接打开正在运行的那个吗？', { home: HOME })
            : (version === undefined || version < SERVER_VERSION
                ? t('同一份数据（{home}）正被一个旧版本的 Kokomi 用着，多半是以前用终端打开的那个。', { home: HOME })
                : t('同一份数据（{home}）正被另一个版本的 Kokomi 用着，多半是以前用终端打开的那个。', { home: HOME })) +
              '\n\n' + t('请先关掉运行它的那个终端窗口（或者在那个窗口里按 Ctrl+C），然后点「重试」。\n她的记忆和聊天都在，不会丢。'),
          buttons: same ? [t('打开那个'), t('退出')] : [t('重试'), t('退出')],
          defaultId: 0,
          cancelId: 1,
        })
    if (response !== 0) return app.quit()
    if (same && other.port) {
      attached = true
      serverUrl = `http://localhost:${other.port}`
      // attached 到已运行的实例：同样让启动星轨先播到终点（由动画时钟主导），到点立即切入主界面。
      revealWhenVoiceSettled()
      updateTray()
      return
    }
  }
  // 与聊天后端并行：本地 TTS 作为隐藏子进程启动（attached 到别的实例时不启动、不接管）
  void ensureTts()
  startServer()
}

// ---------- server in a utility process ----------
const calls = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>()
let callSeq = 0
function call<T = unknown>(fn: string, ...args: unknown[]): Promise<T> {
  if (!child || childGone) return Promise.reject(new Error(t('服务没在运行')))
  return new Promise((ok, no) => {
    const id = ++callSeq
    calls.set(id, { ok, no })
    child!.postMessage({ t: 'call', id, fn, args })
  })
}

function helperPath() {
  const p = app.isPackaged ? join(process.resourcesPath, 'helper', win32 ? 'openfish-screen.exe' : 'openfish-screen') : join(OUT, 'helper', 'openfish-screen')
  return existsSync(p) ? p : undefined
}

function startServer() {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), OPENFISH_HOME: HOME }
  // 只使用 kokomi-home/config.json 里的正式配置：不让外部 shell 的模型覆盖变量（可能是测试 / mock 服务）传进后端。
  // 只删除继承来的覆盖项，不写入任何替代值，也不打印它们。
  delete env.OPENFISH_BASE_URL
  delete env.OPENFISH_API_KEY
  delete env.OPENFISH_MODEL
  if (customHome && !env.OPENFISH_WORKSPACE) env.OPENFISH_WORKSPACE = DEFAULT_WORKSPACE
  const helper = helperPath()
  if (helper) env.OPENFISH_SCREEN_HELPER = helper
  child = utilityProcess.fork(join(OUT, 'server', 'boot.mjs'), [], { serviceName: 'Kokomi 服务' /* i18n-ok: process name */, stdio: 'pipe', env })
  childGone = false
  const pipe = (s: NodeJS.ReadableStream | null) => s?.on('data', (d: Buffer) => log('服务输出：' + d.toString().trim()))
  pipe(child.stdout)
  pipe(child.stderr)
  child.on('message', onChildMessage)
  child.on('exit', (code) => {
    childGone = true
    for (const c of calls.values()) c.no(new Error(t('服务停了')))
    calls.clear()
    if (quitting) return
    log(`服务意外退出（${code}）`)
    if (restarts++ < 2) {
      setTimeout(startServer, 1000)
    } else showError(t('她的服务停下来了，重启了几次都没成功。\n可以彻底退出 Kokomi 再打开试试；如果还不行，日志在：\n{dir}', { dir: join(HOME, 'logs') }))
  })
  child.postMessage({ t: 'start', home: HOME, ...(customHome && !process.env.OPENFISH_WORKSPACE ? { workspace: DEFAULT_WORKSPACE } : {}) })
}

function onChildMessage(m: any) {
  switch (m.t) {
    case 'ready':
      serverUrl = m.url
      if (typeof m.browserSound === 'boolean') {
        browserSound = m.browserSound
        driver.setSound(browserSound)
      }
      if (typeof m.browserHidden === 'boolean') {
        browserHidden = m.browserHidden
        driver.setHidden(browserHidden)
      }
      setInfo(m.info)
      log(`服务启动好了：${serverUrl}`)
      // 等本地 TTS 就绪（有上限）后再把窗口切到正式页面，这样语音按钮一打开就可用；失败/超时照常显示。
      void revealWhenVoiceSettled()
      updateTray()
      return
    case 'browserSound':
      browserSound = !!m.sound
      driver.setSound(browserSound)
      return
    case 'browserHidden':
      browserHidden = !!m.hidden
      driver.setHidden(browserHidden)
      return
    case 'fail':
      log('服务启动失败：' + m.message)
      quitChild()
      return showError(t('启动失败：{msg}\n\n日志在：{dir}', { msg: m.message, dir: join(HOME, 'logs') }))
    case 'event':
      return onEvent(m.e as ShellEvent)
    case 'info':
      return setInfo(m.info)
    case 'screen': {
      const fn = (driver as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[m.m]
      Promise.resolve()
        .then(() => fn.apply(driver, m.a))
        .then(
          (v) => child?.postMessage({ t: 'screen:r', id: m.id, ok: true, v }),
          (e: Error) => child?.postMessage({ t: 'screen:r', id: m.id, ok: false, e: e?.message ?? String(e) }),
        )
      return
    }
    case 'r': {
      const c = calls.get(m.id)
      calls.delete(m.id)
      if (m.ok) c?.ok(m.v)
      else c?.no(new Error(m.e))
      return
    }
  }
}

function quitChild(): Promise<void> {
  const c = child
  if (!c || childGone) return Promise.resolve()
  return new Promise((done) => {
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      done()
    }
    const hard = setTimeout(() => {
      log('服务 8 秒内没停下，强制结束')
      try { c.kill() } catch {}
      const pid = c.pid
      if (win32 && pid) void taskkillTree(pid).then(finish, finish)
      else setTimeout(finish, 800)
    }, 8000)
    c.once('exit', () => {
      clearTimeout(hard)
      finish()
    })
    try {
      c.postMessage({ t: 'stop' })
    } catch {
      clearTimeout(hard)
      try { c.kill() } catch {}
      finish()
    }
  })
}

// ---------- events from the server ----------
function setInfo(next: ShellInfo | null | undefined) {
  if (!next) return
  const langBefore = info.language
  info = { ...info, ...next }
  pets = next.pets ?? pets
  rooms = next.rooms ?? rooms
  if (info.language !== langBefore) {
    setLang(info.language ?? 'system')
    Menu.setApplicationMenu(buildMenu())
    driver?.refreshBar()
  }
  setBadge()
  updateTray()
}

/** A notification per chat: several bubbles of one reply become one notification. */
const notes = new Map<string, { title: string; lines: string[]; icon: string; petId: string; hash: string; timer?: NodeJS.Timeout; shown?: Notification }>()
function onEvent(e: ShellEvent) {
  if (e.type === 'pets') {
    pets = e.pets
    setBadge()
    updateTray()
  } else if (e.type === 'rooms') {
    rooms = e.rooms
    setBadge()
    updateTray()
  } else if (e.type === 'activity') {
    windowPet = e.petId
    driver.setActivity(e.activity as Activity)
    if (e.activity.state === 'waiting_user' && !wayland) driver.reveal(false, 'wait') // without the keyboard; hidden mode: only while she waits (skip on Wayland where showInactive steals focus)
  } else if (e.type === 'message') {
    const p = petOf(e.petId)
    if (p?.muted) return
    queueNote(`pet:${e.petId}`, petName(e.petId), bodyOf(e), e.petId, `#pet=${encodeURIComponent(e.petId)}`)
  } else if (e.type === 'room_message') {
    const r = rooms.find((x) => x.id === e.roomId)
    if (!r || r.muted) return
    queueNote(`room:${e.roomId}`, `${r.name} · ${petName(e.from)}`, bodyOf(e), e.from, `#room=${encodeURIComponent(e.roomId)}`)
  }
}
const bodyOf = (m: { text: string; sticker?: string; images: number }) => m.text || (m.sticker ? t('[表情]') : m.images ? t('[图片]') : '…')
function queueNote(key: string, title: string, line: string, petId: string, hash: string) {
  const front = win && win.isVisible() && win.isFocused() && !win.isMinimized()
  if (front) return
  const n = notes.get(key) ?? { title, lines: [], icon: petOf(petId)?.avatar ?? '', petId, hash }
  n.title = title
  n.lines.push(line)
  clearTimeout(n.timer)
  n.timer = setTimeout(() => void flushNote(key), 1500)
  notes.set(key, n)
}
async function flushNote(key: string) {
  const n = notes.get(key)
  if (!n || !n.lines.length) return
  const lines = n.lines
  n.lines = []
  if (info.notifications === false) return
  if (testRun) return log('通知（测试运行，没交给系统）：' + n.title)
  if (!notifyOk()) return
  n.shown?.close()
  const icon = await avatarImage(n.petId, n.icon)
  const note = new Notification({ title: n.title, body: lines.join('\n').slice(0, 300), silent: info.sound === false, ...(icon ? { icon } : {}) })
  note.on('click', () => openChat(n.hash))
  // Windows shows a toast only for a program it knows (Start menu shortcut with our app id): say in the log what happened
  note.on('show', () => log('通知显示了：' + n.title))
  note.on('failed', (_e, err) => log('通知没显示出来', err))
  note.show()
  n.shown = note
}
/** Her avatar as an image for a notification (an emoji avatar gives none). */
const avatarCache = new Map<string, Electron.NativeImage | null>()
async function avatarImage(petId: string, avatar: string): Promise<Electron.NativeImage | undefined> {
  if (!serverUrl || !avatar.startsWith('/')) return undefined
  const url = `${serverUrl}${avatar}${avatar.startsWith('/files/') ? `?pet=${encodeURIComponent(petId)}` : ''}`
  if (!avatarCache.has(url)) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2000) })
      const img = r.ok ? nativeImage.createFromBuffer(Buffer.from(await r.arrayBuffer())) : null
      avatarCache.set(url, img && !img.isEmpty() ? img.resize({ width: 128, height: 128 }) : null)
    } catch {
      avatarCache.set(url, null)
    }
  }
  return avatarCache.get(url) ?? undefined
}
/** Unread over all chats that are not muted. */
const unreadAll = () => pets.reduce((a, p) => a + (p.muted ? 0 : p.unread), 0) + rooms.reduce((a, r) => a + (r.muted ? 0 : r.unread), 0)
function setBadge() {
  const n = unreadAll()
  ;(globalThis as { __openfishUnread?: number }).__openfishUnread = n // tests read it where the system has no badge count
  if (win32) {
    // Windows: a red dot on the taskbar button and a flash while there is something unread
    if (win && !win.isDestroyed()) {
      win.setOverlayIcon(n > 0 ? redDot() : null, n > 0 ? t('Kokomi：{n} 条新消息', { n }) : '')
      win.flashFrame(n > 0 && !win.isFocused())
    }
  } else app.setBadgeCount(n)
}
let dot: Electron.NativeImage | undefined
/** A small red disc (32x32 BGRA) for the Windows taskbar overlay. */
function redDot() {
  if (dot) return dot
  const s = 32, r = 13, buf = Buffer.alloc(s * s * 4)
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const d = Math.hypot(x + 0.5 - s / 2, y + 0.5 - s / 2)
      const a = Math.max(0, Math.min(1, r + 0.5 - d)), ring = Math.max(0, Math.min(1, r + 2.5 - d)) - a
      const i = (y * s + x) * 4
      // B G R A, premultiplied: red inside, a thin white ring so it shows on dark taskbars
      buf[i] = Math.round(0x3b * a + 255 * ring); buf[i + 1] = Math.round(0x30 * a + 255 * ring); buf[i + 2] = Math.round(0xff * a + 255 * ring); buf[i + 3] = Math.round(255 * (a + ring))
    }
  return (dot = nativeImage.createFromBitmap(buf, { width: s, height: s }))
}
/** Shows the window on one chat (the page follows #pet=<id> / #room=<id>). */
function openChat(hash: string) {
  showWindow()
  if (serverUrl && win && !attached) win.webContents.send('shell:open', hash)
}

// ---------- window ----------
function createWindow() {
  const s = validBounds(state.bounds)
  // first start: 1120x780, but never bigger than the screen (small Windows laptops at 125-150 % or 800x480 Linux displays)
  const wa = screen.getPrimaryDisplay().workArea
  const first = { width: Math.max(320, Math.min(1120, wa.width - 24)), height: Math.max(240, Math.min(780, wa.height - 24)) }
  win = new BrowserWindow({
    ...(s ?? first),
    minWidth: Math.min(360, first.width), minHeight: Math.min(520, first.height), show: false, title: t('心海 · Kokomi'), backgroundColor: bgNow(),
    // macOS: traffic lights over the page. Windows: completely frameless; preload.ts draws the title strip and the
    // minimize / maximize / close buttons itself (no native titleBarOverlay, so no Windows theme-coloured buttons).
    ...(mac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 12 } } : win32 ? { frame: false } : {}),
    autoHideMenuBar: !mac, icon: win32 ? join(ASSETS, 'icon.ico') : mac ? undefined : join(ASSETS, 'icon.png'),
    webPreferences: {
      preload: join(OUT, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true,
      webSecurity: true, spellcheck: false, navigateOnDragDrop: false,
      // 第八轮 r8-waterthread-5 启动保活：窗口失焦/被遮挡/后台期间不节流本页动画与计时器，星轨 0.5s 整星绽放始终完整可见。
      backgroundThrottling: false,
    },
  })
  // Windows at 125-150 % with the hidden title bar: a window made with a size comes out a few pixels wider than asked,
  // so it grew at every start (1004 -> 1007 -> 1011 ...). Setting the content size after it exists comes back exact.
  if (win32 && s) win.setContentBounds({ ...win.getContentBounds(), ...s })
  if (state.maximized) win.maximize()
  showLoading()
  win.once('ready-to-show', () => {
    if (startHidden) return
    if (process.env.OPENFISH_SHELL_NOFOCUS) win?.showInactive() // for automated tests on someone's working Mac
    else win?.show()
  })
  // 诊断快照跟随窗口/页面变化（页面给出 document.title 后，win.getTitle() 就是最终标题）
  win.on('show', () => scheduleDiag())
  win.on('hide', () => scheduleDiag())
  win.on('focus', () => scheduleDiag())
  win.webContents.on('page-title-updated', () => scheduleDiag())
  win.webContents.on('did-finish-load', () => {
    scheduleDiag()
    if (!win || win.isDestroyed()) return
    if (isLoadingUrl(win.webContents.getURL())) onLoadingFinished()
  })
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    log(`页面加载失败（${code} ${desc}）：${url}`)
    scheduleDiag()
    // 只有启动动画页的主文档失败才走「不等动画」的回退；-3（ERR_ABORTED）是被新导航取代，不算失败。
    if (isMainFrame !== false && code !== -3 && isLoadingUrl(url)) onLoadingFailed()
  })
  win.webContents.on('render-process-gone', () => scheduleDiag())
  lockDownContents(win.webContents)
  guardHistory(win.webContents)
  const remember = () => {
    if (!win || win.isMinimized() || win.isFullScreen()) return
    state.maximized = win.isMaximized()
    if (!state.maximized) state.bounds = win32 ? win.getContentBounds() : win.getBounds()
    saveState()
  }
  win.on('resize', remember)
  win.on('move', remember)
  win.on('focus', () => setBadge())
  // 自绘标题栏：最大化/还原状态同步给页面（preload 切换图标与 aria-label）；页面初次加载时用 shell:window-state 同步读取。
  const syncWindowState = () => {
    if (win && !win.isDestroyed()) win.webContents.send('shell:window-state', { maximized: win.isMaximized() })
  }
  win.on('maximize', syncWindowState)
  win.on('unmaximize', syncWindowState)
  if (win32) {
    // the hidden title bar also hides the menu bar, so its keys are handled here
    win.webContents.on('before-input-event', (e, i) => {
      if (i.type !== 'keyDown' || !i.control || i.alt || i.meta) return
      const k = i.key.toLowerCase()
      if (k === 'q' && !i.shift) { e.preventDefault(); app.quit() }
      else if (k === 'w' && !i.shift) { e.preventDefault(); win?.close() }
    })
  }
  win.on('close', (e) => {
    if (quitting) return
    e.preventDefault() // she stays alive in the tray and can write first
    if (win?.isFullScreen()) {
      win.once('leave-full-screen', () => win?.hide())
      win.setFullScreen(false)
    } else win?.hide()
    if (!state.trayHintShown && notifyOk()) {
      state.trayHintShown = true
      saveState()
      new Notification({
        title: t('{name}还在', { name: petName() }),
        body: t('窗口关了她也醒着，会主动找你。点{place}里的 {app} 图标可以打开窗口或彻底退出。', { place: mac ? t('屏幕右上角菜单栏') : t('右下角托盘'), app: APP_NAME }),
        silent: true,
      }).show()
    }
  })
}

// ---------- loading page -> app page ----------
// The window starts on loading.html and goes to the server's page once it answers. The page must never get back to
// loading.html through its own history (a history.back() too many left the window on 「正在叫醒她……」 for good):
// once the app page has loaded, the history is cleared, and a history step onto loading.html goes straight back to the app.
let loadingWanted = true
let appNavPending = false // 已发起主页面的 loadURL、尚未加载完成：期间非强制的 showApp 直接忽略，避免重复导航/整页刷新
function showLoading(error?: string) {
  if (!win || win.isDestroyed()) return
  loadingWanted = true
  // 新一轮 loading：作废旧的动画时钟、切换定时器与已安排状态；重置「稍后通知 TTS」与 pageShown（start loading 时重置相关状态）。
  loadingEpoch++
  revealEpoch = -1
  clearRevealTimer()
  splashClockAt = null
  loadingLoadedAt = null
  loadingLoadFailed = false
  loadingIsError = !!error
  appNavPending = false
  ttsReloadPending = false
  pageShown = false
  // 第三轮：普通启动（无错误）只显示一块与星轨起始夜空同色的纯深蓝底，等后端就绪后直接加载主页面由 React 播放星轨；
  // 不再加载旧自绘 loading.html（避免与 Onboarding finishing 的 React 星轨不一致/出现旧徽记水印）。只有错误卡片才用旧页。
  const blank = 'data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#040c21}</style></head><body></body></html>')
  const url = error ? shellPageUrl('loading.html', { theme: themeNow(), error }) : blank
  void win.loadURL(url).catch((e: Error) => log('加载启动页失败', e))
}
/** 正式主页面完整 URL：第三轮起不再附加 #kokomi-shell；启动星轨由主页面 React 自己播放。 */
function appPageUrl(): string {
  return serverUrl
}
/**
 * 切到正式主页面（第五轮）。所有壳 → 正式页面的路径（到点切换、attached、历史回退、渲染进程崩溃恢复）都走这里，
 * 统一带 #kokomi-shell，前端据此不重播 React 星轨。
 * 幂等：已经显示主页面或主页面正在加载时，非强制调用直接返回 —— 重复的 ready / 迟到回调不会再次 loadURL 刷新页面，
 * 也就不会打断前端的自动问候原声。force=true 仅用于渲染进程崩溃后的恢复（此时 URL 可能仍是主页面地址）。
 */
function showApp(force = false): boolean {
  if (!win || win.isDestroyed() || !serverUrl) return false
  const cur = win.webContents.getURL()
  if (!force) {
    if (pageShown && isAppUrl(cur)) return false
    if (pageShown && appNavPending) return false
  }
  // 崩溃恢复（force）直接重载主页面：若 TTS 还没结论，之后仍按「稍后只派发事件」通知新页面。
  if (force && !ttsSettled && !attached) ttsReloadPending = true
  loadingWanted = false
  pageShown = true
  appNavPending = true
  clearRevealTimer()
  loadingEpoch++ // 作废旧 loading 周期里的一切延迟回调（它们都带着上一代的 epoch）
  revealEpoch = -1
  const epoch = loadingEpoch
  const target = appPageUrl()
  void win.loadURL(target).then(
    () => { if (loadingEpoch === epoch) appNavPending = false },
    (e: Error) => {
      if (loadingEpoch === epoch) appNavPending = false
      log('加载主界面失败', e)
    },
  )
  return true
}
function guardHistory(wc: WebContents) {
  wc.on('did-navigate', (_e, url) => {
    if (isLoadingUrl(url)) {
      if (!loadingWanted && serverUrl) {
        log('窗口退回了加载页，回到她的页面')
        showApp()
      }
    } else if (isOurPage(url)) {
      appNavPending = false
      wc.navigationHistory.clear() // nothing left to go back to
    }
  })
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow()
  if (win!.isMinimized()) win!.restore()
  win!.show()
  win!.focus()
  setBadge()
  writeDiag()
}

function validBounds(b?: ShellState['bounds']) {
  if (!b || b.width < 320 || b.height < 240) return undefined
  const d = screen.getDisplayMatching(b).workArea
  const clamped = { width: Math.min(b.width, d.width), height: Math.min(b.height, d.height) }
  const visible = b.x < d.x + d.width - 80 && b.x + b.width > d.x + 80 && b.y >= d.y - 10 && b.y < d.y + d.height - 80
  return visible ? { ...b, ...clamped } : clamped
}

function showError(text: string) {
  if (!win) return
  showLoading(text)
  if (!startHidden || !win.isVisible()) win.show()
}

// ---------- security ----------
const isLoadingUrl = (url: string) => {
  try {
    const u = new URL(url)
    if (u.protocol === `${SHELL_SCHEME}:` && u.host === 'shell' && u.pathname === '/loading.html') return true
    return u.protocol === 'file:' && u.pathname.endsWith('/loading.html')
  } catch {
    return false
  }
}
const isOurPage = (url: string) => {
  try {
    const u = new URL(url)
    if (u.protocol === `${SHELL_SCHEME}:` && u.host === 'shell') return true
    if (u.protocol === 'file:') return u.pathname.endsWith('/loading.html')
    return !!serverUrl && u.origin === new URL(serverUrl).origin
  } catch {
    return false
  }
}
function openOutside(url: string) {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
}

function lockDownContents(wc: WebContents) {
  wc.on('will-navigate', (e) => {
    if (isOurPage(e.url)) return
    e.preventDefault()
    openOutside(e.url)
  })
  wc.on('will-redirect', (e) => {
    if (!isOurPage(e.url)) e.preventDefault()
  })
  wc.setWindowOpenHandler(({ url }) => {
    openOutside(url)
    return { action: 'deny' }
  })
  wc.on('will-attach-webview', (e) => e.preventDefault())
  wc.on('context-menu', (_e, p) => {
    const items: MenuItemConstructorOptions[] = []
    if (p.isEditable) {
      items.push(
        { label: t('剪切'), role: 'cut', enabled: p.editFlags.canCut },
        { label: t('复制'), role: 'copy', enabled: p.editFlags.canCopy },
        { label: t('粘贴'), role: 'paste', enabled: p.editFlags.canPaste },
        { type: 'separator' },
        { label: t('全选'), role: 'selectAll' },
      )
    } else if (p.selectionText.trim()) items.push({ label: t('复制'), role: 'copy' })
    if (p.linkURL && /^https?:/i.test(p.linkURL) && !isOurPage(p.linkURL)) items.push({ label: t('在浏览器里打开链接'), click: () => openOutside(p.linkURL) })
    if (items.length) Menu.buildFromTemplate(items).popup()
  })
  wc.on('render-process-gone', (_e, d) => {
    log(`界面进程崩了：${d.reason}`)
    if (d.reason !== 'clean-exit' && serverUrl) setTimeout(() => showApp(true), 500)
  })
}

function lockDownSessions() {
  // The chat page needs nothing special; notifications come from the system (below), not from the page.
  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen'])
  const s = session.defaultSession
  s.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed.has(perm)))
  s.setPermissionCheckHandler((_wc, perm) => allowed.has(perm))
  s.on('will-download', (e) => e.preventDefault())
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (ev) => ev.preventDefault())
  })
}

// ---------- bridge for the web UI ----------
function fromUs(e: { sender: WebContents; senderFrame?: Electron.WebFrameMain | null }) {
  return !!win && e.sender === win.webContents && isOurPage(e.senderFrame?.url ?? '')
}
ipcMain.on('shell:info', (e) => {
  e.returnValue = { version: app.getVersion(), dataDir: HOME }
})
// 自绘标题栏的三个窗口按钮（preload.ts 注入）：只接受主窗口里我们自己的页面发来的请求。
ipcMain.on('shell:window-state', (e) => {
  e.returnValue = fromUs(e) && !!win && !win.isDestroyed() ? { maximized: win.isMaximized() } : { maximized: false }
})
ipcMain.on('shell:window-minimize', (e) => {
  if (fromUs(e) && win && !win.isDestroyed()) win.minimize()
})
ipcMain.on('shell:window-toggle-maximize', (e) => {
  if (!fromUs(e) || !win || win.isDestroyed() || win.isFullScreen()) return
  if (win.isMaximized()) win.unmaximize()
  else win.maximize()
})
ipcMain.on('shell:window-close', (e) => {
  if (fromUs(e) && win && !win.isDestroyed()) win.close()
})
// 启动星轨的动画时钟上报（来自 preload 暴露给 loading.html 的窄接口，只接受当前主窗口的 loading 文档）。
// 主进程据此把切换时刻对准「动画时钟起点 + LOADING_TOTAL_MS + LOADING_REVEAL_LEAD_MS」。
ipcMain.on('shell:splash-started', (e, payload: unknown) => {
  if (quitting || pageShown || !win || win.isDestroyed() || e.sender !== win.webContents) return
  if (loadingIsError || loadingLoadFailed) return
  const frameUrl = e.senderFrame?.url || win.webContents.getURL()
  if (!isLoadingUrl(frameUrl)) return
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  const at = typeof p.startedAt === 'number' && Number.isFinite(p.startedAt) ? p.startedAt : NaN
  if (!Number.isFinite(at)) return
  const now = Date.now()
  if (Math.abs(now - at) > 5000) {
    log('启动页上报的动画时钟与系统时钟偏差过大，忽略（回退到加载完成计时）')
    return
  }
  if (typeof p.totalMs === 'number' && p.totalMs !== LOADING_TOTAL_MS) {
    log(`启动页上报的 totalMs=${p.totalMs} 与主进程 LOADING_TOTAL_MS=${LOADING_TOTAL_MS} 不一致：以主进程常量为准，请同步两处`)
  }
  if (splashClockAt === at) return
  splashClockAt = at
  log(`启动页动画时钟起点 ${new Date(at).toISOString()}（IPC 延迟 ${Math.max(0, now - at)} ms）；目标切入时刻 ${new Date(at + LOADING_TOTAL_MS + LOADING_REVEAL_LEAD_MS).toISOString()}`)
  if (revealEpoch === loadingEpoch && !pageShown) armReveal(loadingEpoch)
})
ipcMain.on('shell:theme', (e, theme: string, pref: string | null) => {
  if (!fromUs(e) || !BG[theme]) return
  state.theme = theme
  state.themePref = pref
  win?.setBackgroundColor(BG[theme])
  saveState()
})
ipcMain.handle('shell:login:get', (e) => fromUs(e) && openAtLoginNow())
ipcMain.handle('shell:login:set', (e, on: boolean) => {
  if (!fromUs(e)) return false
  const now = setOpenAtLogin(!!on)
  if (on && !now) throw new Error(t('没能写入开机启动项：请确认使用的是打包后的 Kokomi 桌面程序（Kokomi.exe）。'))
  return now
})
ipcMain.handle('shell:privacy', async (e, kind: string) => {
  if (!fromUs(e)) return false
  if (mac) {
    const pane = kind === 'accessibility' ? 'Privacy_Accessibility' : 'Privacy_ScreenCapture'
    await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`)
    return true
  }
  return false
})
ipcMain.handle('shell:workspace', async (e) => {
  if (!fromUs(e)) return false
  const dir = info.workspace || DEFAULT_WORKSPACE
  // (shared setting, same for every pet)
  mkdirSync(dir, { recursive: true })
  return (await shell.openPath(dir)) === ''
})
ipcMain.handle('shell:external', (e, url: string) => {
  if (!fromUs(e) || !/^https?:\/\//i.test(url)) return false
  openOutside(url)
  return true
})
ipcMain.handle('shell:her-browser', (e) => {
  if (!fromUs(e)) return false
  return driver.reveal(true)
})
ipcMain.handle('shell:her-login', async (e) => {
  if (!fromUs(e)) return { ok: false }
  return driver.openForLogin()
})
const MAX_SAVE_BYTES = 50 * 1024 * 1024
ipcMain.handle('shell:save-file', async (e, filename: unknown, content: unknown) => {
  if (!fromUs(e)) return { saved: false }
  if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > MAX_SAVE_BYTES) return { saved: false }
  if (!win || win.isDestroyed()) return { saved: false }
  const raw = typeof filename === 'string' ? filename.trim() : ''
  const cleaned = raw.split(/[/\\]/).pop()?.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').trim().slice(0, 80) ?? ''
  const safeName = cleaned
    ? (cleaned.toLowerCase().endsWith('.json') ? cleaned : `${cleaned.slice(0, 75)}.json`)
    : 'kokomi-backup.json'
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: join(app.getPath('downloads'), safeName),
    filters: [{ name: 'Kokomi Backup (JSON)', extensions: ['json'] }],
  })
  if (canceled || !filePath) return { saved: false, canceled: true }
  try {
    writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 })
    return { saved: true, path: filePath }
  } catch (err) {
    log('保存导出文件失败', err)
    return { saved: false }
  }
})

/**
 * 开机时自动打开。Windows 上 Electron 写当前用户的 HKCU\...\Run 启动项（值名 Kokomi），指向真正的 Kokomi.exe 加
 * `--hidden`（静默启动到托盘）。测试运行不改系统；开发运行（electron.exe）绝不写入 —— 只有打包好的 Kokomi.exe 才会被写入。
 * 返回写入后系统里的真实状态。
 */
function setOpenAtLogin(on: boolean): boolean {
  // a test run never writes the login items
  if (testRun) {
    log('开机时自动打开（测试运行，没改系统设置）：' + on)
  } else if (linux) {
    if (!app.isPackaged) {
      log('开机时自动打开（Linux 开发运行，跳过写入 autostart）：' + on)
    } else {
      const p = linuxAutostartPath()
      try {
        if (on) {
          const execTarget = (process.env.APPIMAGE || process.execPath).replace(/["\\$`]/g, '\\$&')
          mkdirSync(dirname(p), { recursive: true, mode: 0o700 })
          writeFileSync(
            p,
            [
              '[Desktop Entry]',
              'Type=Application',
              `Name=${APP_NAME}`,
              `Exec="${execTarget}" --hidden`,
              'X-GNOME-Autostart-enabled=true',
              'Terminal=false',
              '',
            ].join('\n'),
            { encoding: 'utf8', mode: 0o600 },
          )
        } else {
          rmSync(p, { force: true })
        }
      } catch (e) {
        log('写入 Linux 开机启动项失败', e)
      }
    }
  } else if (win32) {
    const path = loginExePath()
    if (!path) {
      log('开机时自动打开：没有打包好的 Kokomi.exe，开发运行不会把 electron.exe 写进启动项；系统设置未改动')
    } else {
      try {
        app.setLoginItemSettings({ openAtLogin: !!on, path, args: LOGIN_ARGS })
        log(`开机时自动打开${on ? '开启' : '关闭'}：${path} ${LOGIN_ARGS?.join(' ') ?? ''}；写入后读到 openAtLogin=${openAtLoginNow()}`)
      } catch (e) {
        log('写入开机启动项失败', e)
      }
    }
  } else {
    app.setLoginItemSettings({ openAtLogin: !!on, args: LOGIN_ARGS })
  }
  updateTray()
  Menu.setApplicationMenu(buildMenu())
  return openAtLoginNow()
}

// ---------- tray and menus ----------
function createTray() {
  const img = mac ? nativeImage.createFromPath(join(ASSETS, 'trayTemplate.png')) : nativeImage.createFromPath(join(ASSETS, win32 ? 'icon.ico' : 'tray.png'))
  if (mac) img.setTemplateImage(true)
  tray = new Tray(img)
  if (!mac) {
    tray.on('click', () => showWindow())
    tray.on('double-click', () => showWindow())
  }
  updateTray()
}

function statusLine(p?: ShellPet) {
  if (attached) return t('在另一个 {app} 里运行', { app: APP_NAME })
  if (!serverUrl) return t('正在醒来……')
  const text = p?.status || t('在')
  return text.length > 26 ? text.slice(0, 25) + '…' : text
}

let trayTooltip = ''
function updateTray() {
  if (!tray) return
  const paused = !!state.proactivePaused
  const count = (n: number) => (n > 0 ? `  (${n})` : '')
  const items: MenuItemConstructorOptions[] = [{ label: t('打开 {app}', { app: APP_NAME }), click: () => showWindow() }]
  const hatched = pets.filter((p) => p.onboarded)
  if (hatched.length > 1 || rooms.length) {
    items.push({ type: 'separator' })
    for (const p of hatched.slice(0, 12))
      items.push({ label: `${p.name}${p.muted ? ' 🔕' : ''}${count(p.unread)}`, sublabel: statusLine(p), click: () => openChat(`#pet=${encodeURIComponent(p.id)}`) })
    for (const r of rooms.slice(0, 12)) items.push({ label: `👥 ${r.name}${r.muted ? ' 🔕' : ''}${count(r.unread)}`, click: () => openChat(`#room=${encodeURIComponent(r.id)}`) })
  } else items.push({ label: statusLine(hatched[0]), enabled: false })
  items.push(
    { type: 'separator' },
    {
      label: t('暂停她主动找你'), type: 'checkbox', checked: paused, enabled: !attached && !!serverUrl,
      click: () => void toggleProactive(!paused),
    },
    { label: t('开机时自动打开'), type: 'checkbox', checked: openAtLoginNow(), click: (i) => setOpenAtLogin(i.checked) },
    { type: 'separator' },
    { label: t('彻底退出 {app}', { app: APP_NAME }), click: () => app.quit() },
  )
  tray.setContextMenu(Menu.buildFromTemplate(items))
  // tests read what the tray offers and where its icon is (a menu cannot be opened from a script)
  const n = unreadAll()
  trayTooltip = n ? t('{app}：{n} 条新消息', { app: APP_NAME, n }) : `${APP_NAME} · ${statusLine(hatched[0])}`
  tray.setToolTip(trayTooltip)
  Object.assign(globalThis, {
    __openfishTray: {
      menu: items.map((i) => (i.type === 'separator' ? '-' : String(i.label ?? ''))),
      checked: () => Object.fromEntries(items.filter((i) => i.type === 'checkbox').map((i) => [String(i.label ?? ''), !!i.checked])),
      tooltip: trayTooltip,
      bounds: () => tray?.getBounds(),
    },
  })
  writeDiag()
}

async function toggleProactive(off: boolean) {
  try {
    const was = await call<Record<string, string>>('setProactive', off, state.proactiveBefore ?? {})
    if (off) state.proactiveBefore = was
    state.proactivePaused = off
    saveState()
  } catch (e) {
    log('切换主动消息失败', e)
  }
  updateTray()
}

/** 「关于 Kokomi」：品牌名、版本与许可（不显示上游品牌字样；上游 LICENSE 原件保留在随附 LICENSE 文件中）。 */
function showAbout() {
  const opts: Electron.MessageBoxOptions = {
    type: 'info',
    title: t('关于 {app}', { app: APP_NAME }),
    message: t('{app} · 心海', { app: APP_NAME }),
    detail: t('版本 {version}\n\n心海（Kokomi）的桌面应用：Electron 原生窗口、系统托盘常驻、内嵌聊天界面与本地合成语音。\n许可：MITNC-1.0（衍生作品沿用同一许可，保留原许可声明，详见随附 LICENSE）。', { version: app.getVersion() }),
    buttons: [t('好的')],
    defaultId: 0,
    noLink: true,
  }
  if (win && !win.isDestroyed()) void dialog.showMessageBox(win, opts)
  else void dialog.showMessageBox(opts)
}

function buildMenu() {
  const name = APP_NAME
  const template: MenuItemConstructorOptions[] = []
  if (mac) {
    template.push({
      label: name,
      submenu: [
        { label: t('关于 {name}', { name }), role: 'about' },
        { type: 'separator' },
        { label: t('开机时自动打开'), type: 'checkbox', checked: openAtLoginNow(), click: (i) => setOpenAtLogin(i.checked) },
        { type: 'separator' },
        { label: t('隐藏 {name}', { name }), role: 'hide' },
        { label: t('隐藏其他'), role: 'hideOthers' },
        { label: t('全部显示'), role: 'unhide' },
        { type: 'separator' },
        { label: t('退出 {name}', { name }), accelerator: 'Cmd+Q', click: () => app.quit() },
      ],
    })
  } else {
    template.push({
      label: t('文件'),
      submenu: [
        { label: t('开机时自动打开'), type: 'checkbox', checked: openAtLoginNow(), click: (i) => setOpenAtLogin(i.checked) },
        { type: 'separator' },
        { label: t('关闭窗口'), accelerator: 'Ctrl+W', click: () => win?.close() },
        { label: t('退出'), accelerator: 'Ctrl+Q', click: () => app.quit() },
      ],
    })
  }
  template.push(
    {
      label: t('编辑'),
      submenu: [
        { label: t('撤销'), role: 'undo' },
        { label: t('重做'), role: 'redo' },
        { type: 'separator' },
        { label: t('剪切'), role: 'cut' },
        { label: t('复制'), role: 'copy' },
        { label: t('粘贴'), role: 'paste' },
        { label: t('粘贴并匹配样式'), role: 'pasteAndMatchStyle' },
        { label: t('全选'), role: 'selectAll' },
      ],
    },
    {
      label: t('显示'),
      submenu: [
        { label: t('重新载入'), role: 'reload' },
        { type: 'separator' },
        { label: t('实际大小'), role: 'resetZoom' },
        { label: t('放大'), role: 'zoomIn' },
        { label: t('缩小'), role: 'zoomOut' },
        { type: 'separator' },
        { label: t('全屏'), role: 'togglefullscreen' },
        ...(app.isPackaged && !process.env.OPENFISH_DEVTOOLS ? [] : [{ label: t('开发者工具'), role: 'toggleDevTools' } as MenuItemConstructorOptions]),
      ],
    },
    {
      label: t('窗口'),
      submenu: [
        { label: t('最小化'), role: 'minimize' },
        ...(mac ? [{ label: t('缩放'), role: 'zoom' } as MenuItemConstructorOptions] : []),
        { label: t('关闭窗口'), accelerator: mac ? 'Cmd+W' : undefined, click: () => win?.close(), visible: mac },
        { type: 'separator' },
        { label: t('聊天窗口'), accelerator: mac ? 'Cmd+1' : 'Ctrl+1', click: () => showWindow() },
        { label: t('她的浏览器'), click: () => driver.reveal(true) },
        ...(mac ? [{ type: 'separator' } as MenuItemConstructorOptions, { label: t('前置全部窗口'), role: 'front' } as MenuItemConstructorOptions] : []),
      ],
    },
    {
      label: t('帮助'),
      role: 'help',
      submenu: [
        { label: t('关于 {app}', { app: name }), click: () => showAbout() },
        { type: 'separator' },
        { label: t('打开数据文件夹'), click: () => void shell.openPath(HOME) },
        { label: t('打开日志文件夹'), click: () => void shell.openPath(join(HOME, 'logs')) },
        { label: t('在浏览器里打开'), enabled: true, click: () => serverUrl && void shell.openExternal(serverUrl) },
      ],
    },
  )
  return Menu.buildFromTemplate(template)
}

// ---------- another OpenFish on the same data? ----------
function run(cmd: string, args: string[]): Promise<{ out: string; code?: string }> {
  return new Promise((ok) => execFile(cmd, args, { timeout: 4000 }, (e, out) => ok({ out: String(out ?? ''), code: (e as NodeJS.ErrnoException | null)?.code })))
}
function findOtherInstanceLinuxProc(dbs: string[]): { pid?: number; port?: number } | null {
  const targets = new Set(dbs)
  const matched: { pid: number; inodes: Set<string> }[] = []
  let entries: string[]
  try {
    entries = readdirSync('/proc')
  } catch {
    return null
  }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue
    const pid = Number(name)
    if (!pid || pid === process.pid) continue
    let fds: string[]
    try {
      fds = readdirSync(`/proc/${pid}/fd`)
    } catch {
      continue
    }
    let hasDb = false
    const inodes = new Set<string>()
    for (const fd of fds) {
      try {
        const target = readlinkSync(`/proc/${pid}/fd/${fd}`)
        if (targets.has(target)) hasDb = true
        const m = /^socket:\[(\d+)\]$/.exec(target)
        if (m) inodes.add(m[1])
      } catch {}
    }
    if (hasDb) matched.push({ pid, inodes })
  }
  if (!matched.length) return null
  for (const { pid, inodes } of matched) {
    if (!inodes.size) continue
    for (const table of [`/proc/${pid}/net/tcp`, `/proc/${pid}/net/tcp6`]) {
      try {
        const lines = readFileSync(table, 'utf8').split('\n').slice(1)
        for (const line of lines) {
          const cols = line.trim().split(/\s+/)
          if (cols.length < 10 || cols[3] !== '0A' || !inodes.has(cols[9])) continue
          const portHex = cols[1].split(':')[1]
          const port = portHex ? parseInt(portHex, 16) : 0
          if (port > 0) return { pid, port }
        }
      } catch {}
    }
  }
  return { pid: matched[0].pid }
}
async function serverVersion(port: number): Promise<number | undefined> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/boot`, { signal: AbortSignal.timeout(2000) })
    const v = r.ok ? ((await r.json()) as { version?: unknown }).version : undefined
    return typeof v === 'number' ? v : undefined
  } catch {
    return undefined
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function findOtherInstance(home: string): Promise<{ pid?: number; port?: number } | null> {
  // round 3 keeps the list of pets in hub.db; an older version only opens the first pet's kokomi.db
  const dbs = [join(home, 'hub.db'), join(home, 'kokomi.db')].filter((f) => existsSync(f))
  if (!dbs.length) return null
  if (!win32) {
    const lsof = existsSync('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof'
    const res = await run(lsof, ['-t', '--', ...dbs])
    if (linux && res.code === 'ENOENT') return findOtherInstanceLinuxProc(dbs)
    const pids = res.out.split(/\s+/).map(Number).filter((p) => p && p !== process.pid)
    if (!pids.length) return linux && res.code ? findOtherInstanceLinuxProc(dbs) : null
    for (const pid of pids) {
      const { out } = await run(lsof, ['-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN', '-n', '-P', '-Fn'])
      const m = out.match(/^n.*:(\d+)$/m)
      if (m) return { pid, port: Number(m[1]) }
    }
    return { pid: pids[0] }
  }
  // Windows: no lsof. SQLite keeps a -shm file while a database is open; if one exists, ask the configured port.
  const shm = dbs.filter((f) => existsSync(f + '-shm'))
  if (!shm.length) {
    log(`没有别的 OpenFish 开着这份数据（${dbs.map((f) => f.slice(home.length + 1)).join('、')} 都没有 -shm）`)
    return null
  }
  let port = 5211
  try {
    port = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')).server?.port ?? port
  } catch {}
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/boot`, { signal: AbortSignal.timeout(2500) })
    if (r.ok && 'onboarded' in ((await r.json()) as object)) return { port }
    log(`数据库开着（${shm.length} 个 -shm），端口 ${port} 回了 ${r.status}`)
  } catch (e) {
    log(`数据库开着（${shm.length} 个 -shm），端口 ${port} 没回`, String((e as Error)?.message ?? e))
  }
  return null
}

// ---------- lifecycle ----------
app.on('activate', () => showWindow())
app.on('window-all-closed', () => {
  // stay in the tray
})
app.on('before-quit', (e) => {
  if (quitting && childGone) return
  e.preventDefault()
  if (quitting) return
  quitting = true
  log(`彻底退出 ${APP_NAME}：停止聊天后端、本地 TTS 与托盘`)
  saveState(true)
  writeDiag()
  // Whatever hangs below, the app is gone within 16 s.
  setTimeout(() => {
    log('退出超时，强制结束')
    setTimeout(() => process.kill(process.pid, 'SIGKILL'), 2000)
    app.exit(0)
  }, 16_000)
  void (async () => {
    await driver?.close().catch(() => {})
    await quitChild()
    // attached 到别的 Kokomi 实例时，后台与 TTS 属于那个实例，不能停；自己的实例则一并停掉本地 TTS（9881）。
    if (!attached) await stopTts()
    log('服务已停')
    writeDiag()
    tray?.destroy()
    tray = null
    app.exit(0)
  })()
})
