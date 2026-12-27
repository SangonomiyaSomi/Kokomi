import type { ThemeId } from './api.ts'

// Look and text size are per device (a phone and a computer often want different ones).
// The server copy in config.ui only fills in for a device that has never chosen.
const KEY_THEME = 'openfish:theme', KEY_FS = 'openfish:fs'
export const FS_MIN = 0.8, FS_MAX = 1.6
const BG: Record<Exclude<ThemeId, 'system'>, string> = { light: '#ffffff', dark: '#171717', navy: '#071330' }

const store = (() => { try { return localStorage } catch { return null } })()
const read = (k: string) => store?.getItem(k) ?? null
const write = (k: string, v: string) => { try { store?.setItem(k, v) } catch { /* private mode */ } }

const dark = matchMedia('(prefers-color-scheme: dark)')
// Windows draws classic scrollbars (arrows, grey track); styles.css gives them the app's rounded thumb there only.
if (/Windows/i.test(navigator.userAgent)) document.documentElement.dataset.os = 'win'
let pref: ThemeId = (read(KEY_THEME) as ThemeId) || 'system'
const listeners = new Set<() => void>()

export const resolved = (p: ThemeId = pref): Exclude<ThemeId, 'system'> =>
  p === 'system' ? (dark.matches ? 'dark' : 'light') : (p in BG ? p as Exclude<ThemeId, 'system'> : 'light')

function paint() {
  const t = resolved()
  document.documentElement.dataset.theme = t
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BG[t])
  for (const f of listeners) f()
}
dark.addEventListener('change', () => { if (pref === 'system') paint() })

export const themePref = () => pref
export const hasLocalTheme = () => read(KEY_THEME) !== null
export function setTheme(p: ThemeId, remember = true) {
  pref = p
  if (remember) write(KEY_THEME, p)
  paint()
}
export const onTheme = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }

export const normScale = (v: number) => {
  const s = v > 3 ? v / 100 : v // accept 1.2 or 120
  return Math.min(FS_MAX, Math.max(FS_MIN, Number.isFinite(s) && s > 0 ? s : 1))
}
export const localScale = () => { const v = parseFloat(read(KEY_FS) ?? ''); return Number.isFinite(v) ? normScale(v) : null }
export function setScale(v: number, remember = true) {
  const s = normScale(v)
  document.documentElement.style.setProperty('--fs', String(s))
  if (remember) write(KEY_FS, String(s))
  return s
}
export const currentScale = () => localScale() ?? (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fs')) || 1)

/** Applies the server's choice only where this device has not chosen itself. */
export function adoptServerUi(ui: { theme?: ThemeId; fontScale?: number } | undefined) {
  if (!ui) return
  if (!hasLocalTheme() && ui.theme) setTheme(ui.theme, false)
  if (localScale() === null && ui.fontScale) setScale(ui.fontScale, false)
}

// 程序图标固定为项目原创抽象图标（/art/app-icon/…，见 index.html 与 manifest*.webmanifest）。
// 旧版这里有一个 setTabIcon()：每次换头像或读到档案，都把标签页 favicon 用 canvas 重画成她的圆形头像。
// 那会让 index.html 里的新图标在运行时被旧头像顶掉，所以整段移除；标签页 / 桌面 / 手机安装图标只认这套原创图标。
