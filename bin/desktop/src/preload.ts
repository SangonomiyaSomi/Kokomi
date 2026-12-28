// Preload of the main window. Marks the page as running in the desktop app and offers a few shell functions.
import { contextBridge, ipcRenderer } from 'electron'
import { resolveLang, tFor } from '../../src/i18n/index.ts'

const mac = process.platform === 'darwin'
const win32 = process.platform === 'win32'

function mark() {
  const html = document.documentElement
  if (!html) return false
  html.dataset.shell = 'desktop'
  html.dataset.platform = process.platform
  // macOS: room for the traffic lights; Windows: the self-drawn 32px title strip (preload.ts titleBar; 31px buttons + 1px line)
  html.style.setProperty('--titlebar-inset', mac || win32 ? '32px' : '0px')
  // The window background follows the page theme, so nothing flashes on the next start.
  const report = () => {
    let pref: string | null = null
    try {
      pref = localStorage.getItem('openfish:theme')
    } catch {}
    ipcRenderer.send('shell:theme', html.dataset.theme ?? '', pref)
  }
  new MutationObserver(report).observe(html, { attributes: true, attributeFilter: ['data-theme'] })
  // the page may have set its theme before this ran (boot.js in <head>): report what is there now and once it has loaded
  if (html.dataset.theme) report()
  document.addEventListener('DOMContentLoaded', report, { once: true })
  return true
}
if (!mark()) document.addEventListener('readystatechange', mark, { once: true })

// Windows: the main window is frameless (main.ts frame:false); no native titleBarOverlay / caption buttons are used.
// The title strip AND its minimize / maximize / close buttons are drawn here, on every page of the window (first run,
// loading, chat, error pages alike). Colours come only from the page's own theme variables (--surface / --line /
// --text-2 / --text / --accent); on the loading page, which has none, they fall back to the starry night's pale blue.
// Nothing here follows Windows' accent/theme colours, so no Windows-coloured button patch appears at startup.
// 心海品牌：标题条文字是 Kokomi（内部 id 与 openfishShell 桥名保持不变，网页端依赖它们）。
const APP_NAME = 'Kokomi'
const ICON_MINIMIZE = '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false"><rect x="0" y="5" width="10" height="1" fill="currentColor"/></svg>'
const ICON_MAXIMIZE = '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor"/></svg>'
const ICON_RESTORE = '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false"><path d="M2.5 3V.5h7v7H7" fill="none" stroke="currentColor"/><rect x="0.5" y="2.5" width="6.5" height="6.5" fill="none" stroke="currentColor"/></svg>'
const ICON_CLOSE = '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false"><path d="M.5.5l9 9M9.5.5l-9 9" fill="none" stroke="currentColor"/></svg>'
// 标题条沿用原来的 32px 高度与层级 86（页面 --titlebar-inset 32px 的预留不变）；三个按钮另起一组固定在最高层，
// 这样页面弹窗/遮罩（z-index 90–1200）打开时窗口按钮仍然可用。按钮组与标题条取同一组主题变量，视觉上连成一条。
// 注意：主页面有经典纵向滚动条（自定义的 10px 细条）时，fixed 的 right:0 会停在滚动条左侧，按钮离窗口右缘差 10px。
// 所以标题条用 width:100vw，按钮组用 right:calc(100% - 100vw)（100% 是不含滚动条的布局宽度，100vw 是含滚动条的
// 视口宽度）；有滚动条时按钮组向右多出滚动条宽度，无滚动条时两项相等，始终紧贴窗口真实右缘。
const TITLEBAR_CSS = /* i18n-ok: injected CSS with Chinese comments, not user-facing copy */ `
#openfish-titlebar {
  position: fixed; top: 0; left: 0; width: 100vw; height: 32px; box-sizing: border-box; padding: 0 146px 0 12px; margin: 0;
  font: 12px/31px "Kokomi UI", sans-serif; color: var(--text-2, #cfdcf5);
  background: var(--surface, transparent); border-bottom: 1px solid var(--line, transparent);
  user-select: none; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; -webkit-app-region: drag; z-index: 86;
}
#openfish-titlebar-controls {
  position: fixed; top: 0; right: calc(100% - 100vw); height: 32px; box-sizing: border-box; display: flex; align-items: flex-start;
  margin: 0; padding: 0; background: var(--surface, transparent); border-bottom: 1px solid var(--line, transparent);
  z-index: 100000; -webkit-app-region: no-drag; user-select: none; font: 12px/31px "Kokomi UI", sans-serif;
}
#openfish-titlebar-controls .k-win-btn {
  appearance: none; -webkit-appearance: none; display: flex; align-items: center; justify-content: center;
  width: 46px; height: 31px; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none;
  background: transparent; color: var(--text-2, #cfdcf5); font: inherit; line-height: 1; cursor: default;
  outline: none; -webkit-app-region: no-drag; transition: background-color .12s ease, color .12s ease;
}
#openfish-titlebar-controls .k-win-btn svg { display: block; width: 10px; height: 10px; pointer-events: none; flex: none; }
#openfish-titlebar-controls .k-win-btn:hover,
#openfish-titlebar-controls .k-win-btn:focus-visible { background: rgba(128, 128, 128, .18); color: var(--text, #fff); }
#openfish-titlebar-controls .k-win-btn:active { background: rgba(128, 128, 128, .30); }
#openfish-titlebar-controls .k-win-btn:focus-visible { outline: 2px solid var(--accent, #e7b76c); outline-offset: -2px; }
#openfish-titlebar-controls .k-win-btn.k-win-close:hover,
#openfish-titlebar-controls .k-win-btn.k-win-close:focus-visible { background: #c9485f; color: #fff; }
#openfish-titlebar-controls .k-win-btn.k-win-close:active { background: #ad3b50; color: #fff; }
/* 启动星轨（React <ConstellationSplash />，.cs-splash 是 z-index:100 的全屏层）期间：
   标题条文字/底色必须压在星轨之上，并回到第 2 轮约定的“透明底 + 浅蓝白文字/按钮”（不跟随主题表面色，
   否则右上角只露出一块深色按钮区，看起来像系统原生标题栏）。星轨卸载后自动恢复主题样式与 z-index:86，
   页面弹窗/遮罩仍可像以前一样盖住标题条，只保留最高层的窗口按钮（controls 仍为 100000，压在其上可点击）。 */
html:has(.cs-splash) #openfish-titlebar {
  z-index: 99999; color: #cfdcf5; background: transparent; border-bottom-color: transparent;
}
html:has(.cs-splash) #openfish-titlebar-controls {
  color: #cfdcf5; background: transparent; border-bottom-color: transparent;
}
html:has(.cs-splash) #openfish-titlebar-controls .k-win-btn { color: #cfdcf5; }
`
function titleBar() {
  if (document.getElementById('openfish-titlebar')) return
  const t = (zh: string) => tFor(resolveLang(document.documentElement.lang || navigator.language || 'zh-CN'), zh)
  const style = document.createElement('style')
  style.id = 'openfish-titlebar-style'
  style.textContent = TITLEBAR_CSS
  ;(document.head ?? document.documentElement).appendChild(style)
  const bar = document.createElement('div')
  bar.id = 'openfish-titlebar'
  bar.setAttribute('aria-hidden', 'true')
  bar.textContent = APP_NAME
  document.documentElement.appendChild(bar)

  const controls = document.createElement('div')
  controls.id = 'openfish-titlebar-controls'
  controls.setAttribute('role', 'group')
  controls.setAttribute('aria-label', t('窗口控制'))
  const makeButton = (action: 'minimize' | 'maximize' | 'close', cls: string, label: string, icon: string) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `k-win-btn ${cls}`
    btn.dataset.win = action
    btn.setAttribute('aria-label', label)
    btn.title = label
    btn.innerHTML = icon
    controls.appendChild(btn)
    return btn
  }
  const minBtn = makeButton('minimize', 'k-win-min', t('最小化'), ICON_MINIMIZE)
  const maxBtn = makeButton('maximize', 'k-win-max', t('最大化'), ICON_MAXIMIZE)
  const closeBtn = makeButton('close', 'k-win-close', t('关闭'), ICON_CLOSE)
  document.documentElement.appendChild(controls)

  // 最大化/还原图标跟着窗口真实状态走：点击后由主进程执行，再把新状态广播回来；每次页面加载用同步读取对齐初始状态。
  const applyMaximized = (maximized: boolean) => {
    controls.dataset.maximized = maximized ? 'true' : 'false'
    const label = maximized ? t('还原') : t('最大化')
    maxBtn.innerHTML = maximized ? ICON_RESTORE : ICON_MAXIMIZE
    maxBtn.setAttribute('aria-label', label)
    maxBtn.title = label
  }
  const initial = ipcRenderer.sendSync('shell:window-state') as { maximized?: unknown } | boolean | undefined
  applyMaximized(initial === true || (!!initial && typeof initial === 'object' && initial.maximized === true))
  ipcRenderer.on('shell:window-state', (_e, s: unknown) => {
    if (s && typeof s === 'object' && typeof (s as { maximized?: unknown }).maximized === 'boolean') applyMaximized((s as { maximized: boolean }).maximized)
    else if (typeof s === 'boolean') applyMaximized(s)
  })
  // The page's language switch only changes <html lang>; keep the chrome labels in step without a reload.
  new MutationObserver(() => {
    controls.setAttribute('aria-label', t('窗口控制'))
    minBtn.setAttribute('aria-label', t('最小化'))
    minBtn.title = t('最小化')
    closeBtn.setAttribute('aria-label', t('关闭'))
    closeBtn.title = t('关闭')
    applyMaximized(controls.dataset.maximized === 'true')
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  minBtn.addEventListener('click', () => ipcRenderer.send('shell:window-minimize'))
  maxBtn.addEventListener('click', () => ipcRenderer.send('shell:window-toggle-maximize'))
  closeBtn.addEventListener('click', () => ipcRenderer.send('shell:window-close'))
}
if (win32) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', titleBar, { once: true })
  else titleBar()
}

// The tray or a notification asks to show one chat: the page follows #pet=<id> / #room=<id>.
ipcRenderer.on('shell:open', (_e, hash: unknown) => {
  if (typeof hash === 'string' && /^#(pet|room)=[\w%-]+$/.test(hash)) location.hash = hash
})

const { version } = ipcRenderer.sendSync('shell:info') as { version: string }

const openAtLogin = {
  get: (): Promise<boolean> => ipcRenderer.invoke('shell:login:get'),
  set: (on: boolean): Promise<boolean> => ipcRenderer.invoke('shell:login:set', !!on),
}

/**
 * 启动动画时钟上报（第五轮）：只有壳的 loading.html（正常动画页，不是 ?error 错误页）才允许发这条 IPC。
 * loading.html 在动画时钟起点调用它；主进程用页面的 startedAt 精确对齐「全亮收束 → 切入主界面」。
 * 暴露给主页面的同一个函数会在调用时被这里的 isSplashPage() 拒绝；主进程还会再核对发送者与帧 URL。
 */
function isSplashPage(): boolean {
  try {
    const u = new URL(location.href)
    return u.protocol === 'openfish-shell:' && u.host === 'shell' && u.pathname === '/loading.html' && !u.searchParams.has('error')
  } catch {
    return false
  }
}
function reportSplashStarted(info: unknown): void {
  if (!isSplashPage() || !info || typeof info !== 'object') return
  const src = info as Record<string, unknown>
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const startedAt = num(src.startedAt)
  if (startedAt === null) return
  ipcRenderer.send('shell:splash-started', {
    startedAt,
    startedAtPerf: num(src.startedAtPerf),
    totalMs: num(src.totalMs),
    firstStarMs: num(src.firstStarMs),
    segmentMs: num(src.segmentMs),
  })
}

contextBridge.exposeInMainWorld('openfishShell', {
  platform: process.platform,
  version,
  openAtLogin,
  getOpenAtLogin: openAtLogin.get,
  setOpenAtLogin: openAtLogin.set,
  /** 仅壳的启动页使用：上报动画时钟起点（普通页面调用无效）。 */
  reportSplashStarted,
  /** kind: 'screen' (屏幕录制) or 'accessibility' (辅助功能). Opens the right page of the system settings. */
  openPrivacySettings: (kind: 'screen' | 'accessibility'): Promise<boolean> => ipcRenderer.invoke('shell:privacy', String(kind)),
  /** Opens her work folder in Finder / Explorer. */
  revealWorkspace: (): Promise<boolean> => ipcRenderer.invoke('shell:workspace'),
  /** Opens an http(s) link in the normal browser. */
  openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('shell:external', String(url)),
  /** Shows her own browser window (if she has one open). */
  showHerBrowser: (): Promise<boolean> => ipcRenderer.invoke('shell:her-browser'),
  /** Opens the owner's login window using her own persistent browser profile. */
  openHerLogin: (): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('shell:her-login'),
  /** Saves a backup JSON file via the native save dialog. */
  saveFile: (filename: string, content: string): Promise<{ saved: boolean; canceled?: boolean; path?: string }> =>
    ipcRenderer.invoke('shell:save-file', String(filename), String(content)),
})
