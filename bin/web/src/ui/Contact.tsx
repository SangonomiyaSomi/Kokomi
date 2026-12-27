// 联系作者：Kokomi 作者自己的两个主页（Bilibili 与 GitHub）和一份可复制的版本信息。
// 只打开下面两个固定地址；不会把用户的宠物、聊天、key 或设置放进链接或剪贴板。
import { useEffect, useState } from 'react'
import { set, toast } from '../store.ts'
import { Icon, type IconName } from '../icons.tsx'
import { LANG_NAMES, t, tk, uiLang } from '../i18n.ts'
import { onBack } from '../back.ts'
import { shell } from '../shell.ts'
import { version as webVersion } from '../../package.json'
import './contact.css'

export const CONTACT = {
  bilibili: 'https://space.bilibili.com/389368039',
  github: 'https://github.com/SangonomiyaSomi',
} as const

const LINKS: { id: keyof typeof CONTACT; icon: IconName; title: string; desc: string }[] = [
  { id: 'bilibili', icon: 'bilibili', title: tk('Bilibili 主页'), desc: tk('来 B 站找我，视频和日常都在这里') },
  { id: 'github', icon: 'github', title: tk('GitHub 主页'), desc: tk('我写的代码和开源项目都在这里') },
]

/** The address as people read it: no https://, no trailing slash; on a narrow screen it breaks after a slash. */
const shown = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '').split('/').flatMap((p, i) => i ? [<wbr key={i} />, '/' + p] : [p])

const OS: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }
function osOfBrowser(): string {
  const ua = navigator.userAgent
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iOS'
  if (/Android/.test(ua)) return 'Android'
  if (/Windows/.test(ua)) return 'Windows'
  if (/Macintosh|Mac OS X/.test(ua)) return 'macOS'
  if (/Linux|X11/.test(ua)) return 'Linux'
  return ''
}

/** Version, where it runs and the interface language: the only things 「复制版本信息」 copies. */
export function versionInfo() {
  const s = shell() as ({ version?: string; platform?: string } | undefined)
  const desktop = !!s?.platform
  const version = (desktop && s?.version) || webVersion
  const os = desktop ? (OS[s!.platform!] ?? s!.platform!) : osOfBrowser()
  const where = desktop ? t('桌面应用（{os}）', { os }) : os ? t('浏览器（{os}）', { os }) : t('浏览器')
  const lang = LANG_NAMES[uiLang()]
  const text = [`Kokomi ${version}`, t('运行在：{where}', { where }), t('界面语言：{lang}', { lang })].join('\n')
  return { version, where, lang, text }
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true }
  } catch { /* fall through: a phone on http:// has no clipboard API */ }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch { ok = false }
  ta.remove()
  return ok
}

export function Contact({ phone }: { phone: boolean }) {
  const info = versionInfo()
  const [copied, setCopied] = useState(false)
  // phone: the page is opened from 设置, so back goes there
  useEffect(() => { if (phone) return onBack(() => set({ tab: 'settings' })) }, [phone])
  useEffect(() => { if (!copied) return; const id = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(id) }, [copied])

  const copy = async () => {
    if (await copyText(info.text)) setCopied(true)
    else toast(t('没能复制，请手动选中上面的版本信息'), 'error')
  }

  return (
    <section className="page contact" aria-labelledby="ct-title">
      <header className="page-head">
        <div className="ct-head">
          {phone && <button type="button" className="icon-btn" onClick={() => set({ tab: 'settings' })} aria-label={t('回到设置')}><Icon name="back" size={22} /></button>}
          <h1 id="ct-title">{t('联系作者')}</h1>
        </div>
      </header>

      <div className="ct-hello">
        <img src="/art/app-icon/icon-192.png" alt="" width={56} height={56} />
        <p>{t('这里是 Kokomi，心海陪在你身边。遇到问题、想提建议，或者只是想聊聊使用感受，欢迎来 Bilibili 或 GitHub 找我。')}</p>
      </div>

      <ul className="ct-links">
        {LINKS.map(l => (
          <li key={l.id}>
            <a className={'ct-link ct-' + l.id} href={CONTACT[l.id]} target="_blank" rel="noopener noreferrer">
              <span className="ct-ic"><Icon name={l.icon} size={22} /></span>
              <span className="ct-text">
                <strong>{t(l.title)}</strong>
                <span className="ct-desc">{t(l.desc)}</span>
                <span className="ct-url">{shown(CONTACT[l.id])}</span>
              </span>
              <span className="ct-go"><Icon name="external" size={18} /><span className="sr-only">{t('（在浏览器里打开）')}</span></span>
            </a>
          </li>
        ))}
      </ul>

      <div className="ct-version" role="group" aria-labelledby="ct-ver-h">
        <div className="ct-version-top">
          <h2 id="ct-ver-h">{t('版本信息')}</h2>
          <button type="button" className={'btn small' + (copied ? ' ct-copied' : '')} onClick={() => void copy()}>
            <Icon name={copied ? 'check' : 'copy'} size={16} />{copied ? t('复制好了') : t('复制版本信息')}
          </button>
        </div>
        <dl className="ct-facts">
          <div><dt>{t('版本')}</dt><dd className="num">Kokomi {info.version}</dd></div>
          <div><dt>{t('运行在')}</dt><dd>{info.where}</dd></div>
          <div><dt>{t('界面语言')}</dt><dd>{info.lang}</dd></div>
        </dl>
        <p className="hint">{t('反馈问题时把这几行贴上，能更快找到原因。只有版本、系统和界面语言，没有你的聊天记录和 key。')}</p>
      </div>
    </section>
  )
}

/** Phone: the way in, at the foot of 设置 (the bottom bar has no room for a sixth button). */
export function ContactEntry() {
  return (
    <div className="ct-entry-wrap">
      <button type="button" className="ct-entry" onClick={() => set({ tab: 'contact' })}>
        <span className="ct-ic"><Icon name="mail" size={22} /></span>
        <span className="ct-text"><strong>{t('联系作者')}</strong><span className="ct-desc">{t('作者的 Bilibili 和 GitHub')}</span></span>
        <Icon name="chevron" size={18} />
      </button>
    </div>
  )
}
