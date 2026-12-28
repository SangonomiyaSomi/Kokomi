import { useEffect, useRef, useState } from 'react'
import { onBack } from '../back.ts'
import { LANG_NAMES, LANGS, setLangPref, t, uiLang, useLang, type Lang } from '../i18n.ts'
import { Icon } from '../icons.tsx'
import { boot } from '../store.ts'
import {
  closeModeSwitcher, getLanConfig, isMobileApp, pairLanServer, parseServerInput, pingLanServer,
  setMobileMode, useMobileMode, useModeSwitcherOpen, openModeSwitcher, type MobileMode, type PingResult,
} from './bridge.ts'
import './mobile.css'

export interface ConnectScreenProps {
  /** Called after LAN pairing succeeds. Defaults to re-running boot(). */
  onConnected?: (mode: Exclude<MobileMode, 'unset'>) => void
  /** Optional cancel callback when opened from Settings while a mode is already active. */
  onCancel?: () => void
}

export function ConnectScreen({ onConnected, onCancel }: ConnectScreenProps) {
  useLang()
  const curLang = uiLang()
  const curMode = useMobileMode()
  const switcherOpen = useModeSwitcherOpen()
  const savedLan = getLanConfig()

  const canCancel = curMode !== 'unset' && (switcherOpen || Boolean(onCancel))

  const [addr, setAddr] = useState(() => savedLan?.serverUrl.replace(/^http:\/\//, '') ?? '')
  const [pin, setPin] = useState('')
  const [pinging, setPinging] = useState(false)
  const [ping, setPing] = useState<PingResult | null>(null)
  const [pairing, setPairing] = useState(false)
  const [pairErr, setPairErr] = useState('')
  const [autoPinNotice, setAutoPinNotice] = useState('')
  const pingSeq = useRef(0)

  const finish = (nextMode: Exclude<MobileMode, 'unset'>) => {
    closeModeSwitcher()
    if (onConnected) onConnected(nextMode)
    else void boot()
  }

  const handleCancel = () => {
    closeModeSwitcher()
    onCancel?.()
  }

  useEffect(() => {
    if (!canCancel) return
    return onBack(handleCancel)
  }, [canCancel])

  const runPing = async (rawAddr: string) => {
    const trimmed = rawAddr.trim()
    if (!trimmed) {
      setPing(null)
      setPinging(false)
      return
    }
    const seq = ++pingSeq.current
    setPinging(true)
    const res = await pingLanServer(trimmed)
    if (seq !== pingSeq.current) return
    setPing(res)
    setPinging(false)
  }

  const onAddrChange = (val: string) => {
    setPairErr('')
    // Smart QR URL extraction: e.g. http://192.168.1.5:5211/#pair=123456
    if (/[#?&]pair=\d{4,8}\b/i.test(val)) {
      const parsed = parseServerInput(val)
      if (parsed.serverUrl) setAddr(parsed.serverUrl)
      else setAddr(val)
      if (parsed.pin) {
        setPin(parsed.pin)
        setAutoPinNotice(parsed.pin)
      }
      void runPing(parsed.serverUrl || val)
      return
    }
    setAddr(val)
  }

  // Real-time debounced /api/ping check while typing server IP:Port
  useEffect(() => {
    const trimmed = addr.trim()
    if (!trimmed || trimmed.length < 4) {
      setPing(null)
      return
    }
    const tm = setTimeout(() => { void runPing(trimmed) }, 550)
    return () => clearTimeout(tm)
  }, [addr])

  const resumeSavedLan = () => {
    if (!savedLan?.serverUrl) return
    setMobileMode('lan')
    finish('lan')
  }

  const submitLanPair = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pairing || !addr.trim() || pin.trim().length < 4) return
    setPairing(true)
    setPairErr('')
    try {
      await pairLanServer(addr, pin)
      finish('lan')
    } catch (err) {
      setPairErr(err instanceof Error ? err.message : String(err))
    } finally {
      setPairing(false)
    }
  }

  return (
    <div className="mc-veil" role="dialog" aria-modal="true" aria-labelledby="mc-title">
      <div className="mc-wrap">
        <header className="mc-topbar">
          <div className="mc-topbar-row">
            {canCancel ? (
              <button type="button" className="mc-back-btn" onClick={handleCancel}>
                <Icon name="back" size={18} />
                <span>{t('返回')}</span>
              </button>
            ) : <span />}
          </div>

          <div className="mc-langs" role="radiogroup" aria-label="Language">
            {LANGS.map((l: Lang) => (
              <button
                key={l}
                type="button"
                role="radio"
                lang={l}
                aria-checked={curLang === l}
                className={'mc-lang-pill' + (curLang === l ? ' on' : '')}
                onClick={() => setLangPref(l)}
              >
                {LANG_NAMES[l]}
              </button>
            ))}
          </div>
        </header>

        <section className="mc-hero">
          <div className="mc-logo-wrap" aria-hidden="true">
            <img src="/art/app-icon/icon-192.png" alt="" width={68} height={68} />
          </div>
          <h1 id="mc-title" className="mc-brand">Kokomi</h1>
          <p className="mc-tagline">{t('在手机上陪心海过她的小日子')}</p>
          <p className="mc-sub">{t('连上同一个 Wi-Fi 下电脑版 Kokomi，和电脑上的心海共享全部记忆与日常。')}</p>
        </section>

        <div className="mc-cards">
          {/* LAN only: the phone is a remote UI for Kokomi running on the PC. Standalone mode was removed. */}
          <article className={'mc-card' + (curMode === 'lan' ? ' active' : '')}>
            <div className="mc-card-head">
              <span className="mc-card-ic" aria-hidden="true"><Icon name="monitor" size={23} /></span>
              <div className="mc-card-title-wrap">
                <div className="mc-card-title-row">
                  <h2>{t('连接电脑版（局域网）')}</h2>
                  <span className="mc-badge soft">{t('Wi-Fi 同步')}</span>
                </div>
                <p className="mc-card-desc">
                  {t('用手机和电脑上的心海聊天、看动态与秘密日记。')}
                </p>
              </div>
            </div>

            {savedLan?.serverUrl && savedLan.token && (
              <button type="button" className="btn mc-resume-btn" onClick={resumeSavedLan}>
                <span>{t('恢复上次的电脑连接（{url}）', { url: savedLan.serverUrl.replace(/^https?:\/\//, '') })}</span>
                <Icon name="chevron" size={17} />
              </button>
            )}

            <form className="mc-lan-form" onSubmit={e => void submitLanPair(e)}>
              <div className="mc-field">
                <label className="mc-field-label" htmlFor="mc-lan-addr">
                  {t('电脑地址（或直接粘贴扫码链接）')}
                </label>
                <div className="mc-addr-row">
                  <input
                    id="mc-lan-addr"
                    type="url"
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={addr}
                    onChange={e => onAddrChange(e.target.value)}
                    placeholder={t('比如 192.168.1.5:5211 或粘贴 #pair= 链接')}
                  />
                  <button
                    type="button"
                    className="btn"
                    disabled={pinging || !addr.trim()}
                    onClick={() => void runPing(addr)}
                  >
                    {pinging ? <><span className="spinner" />{t('检测中…')}</> : t('测试连接')}
                  </button>
                </div>
              </div>

              {ping && (
                <div className={'mc-ping-box ' + (ping.ok ? 'ok' : 'bad')} role="status" aria-live="polite">
                  <Icon name={ping.ok ? 'check' : 'alert'} size={18} />
                  <div className="mc-ping-text">
                    <b>
                      {ping.ok
                        ? `${t('已连上电脑 Kokomi')}${ping.version ? ` (v${ping.version})` : ''}`
                        : ping.error}
                    </b>
                    {!ping.ok && ping.hint && <small>{ping.hint}</small>}
                    {ping.ok && autoPinNotice && (
                      <small>{t('已识别配对码 {pin}，点下面按钮即可配对', { pin: autoPinNotice })}</small>
                    )}
                  </div>
                </div>
              )}

              <div className="mc-field">
                <label className="mc-field-label" htmlFor="mc-lan-pin">
                  {t('6 位配对码')}
                </label>
                <input
                  id="mc-lan-pin"
                  className="mc-pin-input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  value={pin}
                  onChange={e => {
                    setPairErr('')
                    setAutoPinNotice('')
                    setPin(e.target.value.replace(/\D/g, ''))
                  }}
                  placeholder={t('在电脑 Kokomi 打开「设置 → 手机配对」查看')}
                />
              </div>

              {pairErr && (
                <div className="mc-ping-box bad" role="alert">
                  <Icon name="alert" size={18} />
                  <div className="mc-ping-text"><b>{pairErr}</b></div>
                </div>
              )}

              <button
                type="submit"
                className="btn primary mc-cta"
                disabled={pairing || !addr.trim() || pin.trim().length < 4}
              >
                {pairing ? <><span className="spinner" />{t('正在配对…')}</> : (
                  <>
                    <Icon name="link" size={18} />
                    <span>{t('配对并连接电脑')}</span>
                  </>
                )}
              </button>
            </form>
          </article>
        </div>
      </div>
    </div>
  )
}

/** Convenience overlay gate for App.tsx: shows ConnectScreen automatically when mobile mode is 'unset' or when user tapped "切换连接模式". */
export function MobileConnectGate({ onConnected }: { onConnected?: (mode: Exclude<MobileMode, 'unset'>) => void }) {
  const mode = useMobileMode()
  const switcherOpen = useModeSwitcherOpen()
  if (!isMobileApp()) return null
  if (mode !== 'unset' && !switcherOpen) return null
  return <ConnectScreen onConnected={onConnected} />
}

/** Ready-made Settings card for Android/mobile: displays current connection mode and opens ConnectScreen on tap. */
export function MobileConnectionSection() {
  useLang()
  const mode = useMobileMode()
  if (!isMobileApp()) return null
  const lan = getLanConfig()
  const isLan = mode === 'lan'
  return (
    <div className="mc-settings-card" role="region" aria-label={t('连接模式')}>
      <div className="mc-settings-info">
        <span className="mc-card-ic" aria-hidden="true">
          <Icon name={isLan ? 'monitor' : 'phone'} size={20} />
        </span>
        <div className="mc-settings-text">
          <strong>{t('连接模式')}</strong>
          <span>
            {isLan
              ? t('当前：已连接电脑版（{url}）', { url: lan?.serverUrl.replace(/^https?:\/\//, '') || 'LAN' })
              : t('当前：未连接电脑版')}
          </span>
        </div>
      </div>
      <button type="button" className="btn" onClick={openModeSwitcher}>
        <Icon name="link" size={16} />
        <span>{isLan ? t('切换连接模式') : t('连接电脑版（局域网）')}</span>
      </button>
    </div>
  )
}
