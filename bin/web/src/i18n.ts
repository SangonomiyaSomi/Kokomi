import { useSyncExternalStore } from 'react'
import { addArea, fmtAgo, fmtCompact, fmtDate, fmtNumber, getLang, LANG_NAMES, LANGS, onLangChange, resolveLang, setLang, t, tFor, tk, type Lang } from '../../src/i18n/index.ts'
import webKokomiCopy from './i18n-areas/kokomi-copy.ts'

// 只有 web 页面用到的文案（第三轮：单角色设置标签、固定名字、联系作者 Bilibili/GitHub 等），在这里并入字典。
addArea('web-kokomi-copy', webKokomiCopy)

// The page speaks config.ui.language ('system' = this browser's language: zh-TW/HK/Hant -> 繁體, other zh -> 简体, the rest English).
// t('正在读设置…') with the zh-CN text as the key; t('给{name}换个头像', { name }). Dictionaries live in src/i18n (web: areas/web.ts).
// A switch takes effect at once: the root calls useLang(), so the whole tree renders again.

export { t, tFor, tk, onLangChange, LANGS, LANG_NAMES, fmtAgo, fmtCompact, fmtDate, fmtNumber }
export type { Lang }
export type LangPref = Lang | 'system'

const KEY = 'openfish:lang' // the last choice on this device, so the first paint (and the pairing page) speak it too
const store = (() => { try { return localStorage } catch { return null } })()
const known = (v: unknown): v is LangPref => v === 'system' || v === 'zh-CN' || v === 'zh-TW' || v === 'en' || v === 'ja'

/** Browser languages in order of preference; the first one decides. */
export const browserLang = (): Lang => resolveLang(navigator.languages?.[0] || navigator.language || 'en')

// 第五轮 · 全站统一字体：所有语言、所有文字都先走心海游戏同款的 Kokomi UI（public/fonts/gi-zh-cn.ttf，@font-face 在 fonts.css）。
// paint() 会把下面的栈写到 <html style="--font: …">（内联样式比 :root 样式表优先），所以这里必须同样以 "Kokomi UI" 开头，
// 否则切语言/首次加载时会把 --font 覆盖回系统字体栈（这是之前实测发现字体没生效的唯一原因）。
// "Kokomi UI" 之后的系统字体只作缺字/emoji 的逐字回退（Segoe UI Emoji 等也由 fonts.css 的 --font 保留）。
const FONT_FALLBACK = '"Segoe UI Emoji", "Segoe UI Symbol", "Apple Color Emoji", "Noto Color Emoji"'
const FONTS: Record<Lang, string> = {
  'zh-CN': `"Kokomi UI", ${FONT_FALLBACK}, "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", sans-serif`,
  'zh-TW': `"Kokomi UI", ${FONT_FALLBACK}, "Microsoft JhengHei UI", "PingFang TC", "Noto Sans CJK TC", sans-serif`,
  en: `"Kokomi UI", ${FONT_FALLBACK}, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`,
  ja: `"Kokomi UI", ${FONT_FALLBACK}, "Yu Gothic UI", "Hiragino Sans", "Meiryo", "Noto Sans CJK JP", sans-serif`,
}

let pref: LangPref = (() => { const v = store?.getItem(KEY); return known(v) ? v : 'system' })()

function paint(l: Lang) {
  const d = document.documentElement
  d.lang = l
  d.style.setProperty('--font', FONTS[l])
  document.getElementById('manifest')?.setAttribute('href', l === 'zh-CN' ? '/manifest.webmanifest' : `/manifest.${l}.webmanifest`)
}
onLangChange(paint)
setLang(pref === 'system' ? browserLang() : pref)
paint(getLang())
addEventListener('languagechange', () => { if (pref === 'system') setLang(browserLang()) })

export const uiLang = getLang
export const langPref = () => pref
/** Follows config.ui.language; also remembered on this device for the next first paint. */
export function setLangPref(p: string | undefined | null) {
  pref = known(p) ? p : 'system'
  try { store?.setItem(KEY, pref) } catch { /* private mode */ }
  setLang(pref === 'system' ? browserLang() : pref)
}
const subscribe = (f: () => void) => onLangChange(() => f())
export const useLang = () => useSyncExternalStore(subscribe, getLang)

// ---------- formats used across the page ----------
export const num = (n: number) => fmtNumber(n)
export const hm = (ts: number) => new Intl.DateTimeFormat(getLang() === 'en' ? 'en-US' : getLang() === 'ja' ? 'ja-JP' : getLang(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ts)

/** 今天 / 昨天 / 星期三 / 12月17日 / 2025年12月17日, in the page language. */
export function dayLabel(ts: number, now = Date.now()): string {
  const d = new Date(ts), n = new Date(now)
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((start(n) - start(d)) / 86400000)
  if (diff === 0) return t('今天')
  if (diff === 1) return t('昨天')
  const loc = getLang() === 'en' ? 'en-US' : getLang() === 'ja' ? 'ja-JP' : getLang()
  if (diff > 0 && diff < 7) return new Intl.DateTimeFormat(loc, { weekday: 'long' }).format(d)
  const o: Intl.DateTimeFormatOptions = getLang() === 'en' ? { month: 'short', day: 'numeric' } : { month: 'long', day: 'numeric' }
  if (d.getFullYear() !== n.getFullYear()) o.year = 'numeric'
  return new Intl.DateTimeFormat(loc, o).format(d)
}
/** 刚刚 / 5 分钟前 / … then the day. */
export function ago(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 60) return t('刚刚')
  if (s < 86400) return fmtAgo(ts, now)
  return dayLabel(ts, now)
}
