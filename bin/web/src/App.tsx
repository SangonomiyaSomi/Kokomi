import { useEffect, useRef, useState } from 'react'
import { boot, dismissToast, get, onIncoming, openPet, profileOf, set, toast, totalUnread, useStore, type Tab } from './store.ts'
import { Icon, type IconName } from './icons.tsx'
import { avatarUrl, petName } from './util.ts'
import { t, tk } from './i18n.ts'
import { Avatar } from './ui/Avatar.tsx'
import { Chat } from './ui/Chat.tsx'
import { Live } from './ui/Live.tsx'
import { Memory } from './ui/Memory.tsx'
import { Settings } from './ui/Settings.tsx'
import { Setup, KeyStep } from './ui/Onboarding.tsx'
import { AvatarDialog } from './ui/AvatarPicker.tsx'
import { Offline, Pair } from './ui/Pair.tsx'
import { Sheets } from './ui/Manage.tsx'
import { Stats } from './ui/Stats.tsx'
import { Contact, ContactEntry } from './ui/Contact.tsx'
import { Feed } from './ui/Feed.tsx'
import { UpdateBanner } from './ui/UpdateBanner.tsx'
import { ConstellationSplash } from './ui/ConstellationSplash.tsx'
import { WelcomeGreeting } from './ui/WelcomeGreeting.tsx'
import { SPLASH_TOTAL_MS, SPLASH_UNMOUNT_GRACE_MS } from './ui/constellationTimeline.ts'
import { bootSplashProbe, settleSplashProbe } from './ui/splashMode.ts'
import { ConnectScreen, MobileConnectGate } from './mobile/ConnectScreen.tsx'
import { initMobileNotifications, isMobileApp, isMobileNotifySupported, sendMobileNotification, useMobileMode } from './mobile/bridge.ts'

function useMedia(q: string) {
  const [m, setM] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const mq = matchMedia(q)
    const f = () => setM(mq.matches)
    mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [q])
  return m
}

// The phone keyboard shrinks the visual viewport; size the app to it so the composer stays above the keyboard.
function useViewport() {
  const [kb, setKb] = useState(false)
  const baseRef = useRef({ h: 0, w: 0 })

  useEffect(() => {
    const vv = window.visualViewport
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean
        Plugins?: {
          Keyboard?: {
            addListener?: (event: string, cb: () => void) => Promise<{ remove: () => Promise<void> }> | { remove: () => void }
          }
        }
      }
    }).Capacitor
    const isNative = !!cap?.isNativePlatform?.()
    const kbPlugin = isNative ? cap?.Plugins?.Keyboard : undefined
    const hasNativeKb = typeof kbPlugin?.addListener === 'function'

    const handles: Array<Promise<{ remove: () => Promise<void> }> | { remove: () => void }> = []
    if (hasNativeKb && kbPlugin?.addListener) {
      try {
        handles.push(kbPlugin.addListener('keyboardWillShow', () => setKb(true)))
        handles.push(kbPlugin.addListener('keyboardDidShow', () => setKb(true)))
        handles.push(kbPlugin.addListener('keyboardWillHide', () => setKb(false)))
        handles.push(kbPlugin.addListener('keyboardDidHide', () => setKb(false)))
      } catch { /* fall back to visualViewport */ }
    }

    if (!vv) {
      return () => {
        for (const h of handles) void Promise.resolve(h).then(x => x?.remove?.()).catch(() => {})
      }
    }

    let raf = 0
    let lastH = -1
    let lastTop = -1
    let usingNativeResize = false

    const apply = () => {
      raf = 0
      const w = vv.width || window.innerWidth
      const h = vv.height
      const top = vv.offsetTop
      const base = baseRef.current
      if (!base.h || Math.abs(w - base.w) > 40) {
        base.w = w
        base.h = Math.max(h, window.innerHeight)
      } else if (h > base.h) {
        base.h = h
      }

      const root = document.documentElement.style
      // On Android adjustResize, vv.height tracks window.innerHeight natively with offsetTop === 0;
      // avoid fighting native resize with JS inline CSS variables.
      if (isNative && Math.abs(h - window.innerHeight) < 2 && Math.abs(top) < 1) {
        if (!usingNativeResize) {
          root.removeProperty('--app-h')
          root.removeProperty('--app-top')
          lastH = -1
          lastTop = -1
          usingNativeResize = true
        }
      } else {
        usingNativeResize = false
        if (Math.abs(h - lastH) >= 1) {
          lastH = h
          root.setProperty('--app-h', Math.round(h) + 'px')
        }
        if (Math.abs(top - lastTop) >= 1) {
          lastTop = top
          root.setProperty('--app-top', Math.round(top) + 'px')
        }
      }

      if (!hasNativeKb) {
        setKb(h < base.h * 0.84)
      }
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(apply)
    }

    const onOrient = () => {
      baseRef.current = { h: 0, w: 0 }
      schedule()
    }

    apply()
    vv.addEventListener('resize', schedule)
    vv.addEventListener('scroll', schedule)
    window.addEventListener('orientationchange', onOrient)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      vv.removeEventListener('resize', schedule)
      vv.removeEventListener('scroll', schedule)
      window.removeEventListener('orientationchange', onOrient)
      for (const h of handles) void Promise.resolve(h).then(x => x?.remove?.()).catch(() => {})
    }
  }, [])
  return kb
}

let audio: AudioContext | null = null
function bloop() {
  try {
    audio ??= new AudioContext()
    const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime
    o.type = 'sine'
    o.frequency.setValueAtTime(520, at); o.frequency.exponentialRampToValueAtTime(880, at + 0.12)
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.12, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.3)
    o.connect(g).connect(audio.destination); o.start(at); o.stop(at + 0.32)
  } catch { /* no audio */ }
}

function useAlerts() {
  useEffect(() => {
    const title = () => {
      const s = get(), name = petName(s.profile)
      document.title = s.unread ? t('({n}) 有新消息', { n: s.unread }) : t('{name} · Kokomi', { name })
    }
    title()
    const off = onIncoming(x => {
      const s = get()
      const head = petName(profileOf(x.from))
      const preview = x.text ? x.text.slice(0, 60) : x.sticker ? t('[表情]') : x.images ? t('[图片]') : ''
      const open = () => openPet(x.view.id)
      if (x.muted) return
      if (s.config?.ui.sound && !x.visible) bloop()
      const hidden = document.hidden || document.visibilityState !== 'visible'
      const unfocused = hidden || !document.hasFocus()
      if (hidden) {
        set(st => ({ unread: st.unread + 1 })); title()
      }
      if (s.config?.ui.notifications) {
        if (isMobileNotifySupported()) {
          if (unfocused || !x.visible) {
            void sendMobileNotification(head, preview, { tag: 'openfish-' + x.view.id })
          }
        } else if (hidden && 'Notification' in window && Notification.permission === 'granted') {
          try {
            // 第四轮：系统通知的图标先用心海头像；没有头像时退回新的命之座程序图标（旧的 PWA 图标目录已删除）
            const n = new Notification(head, { body: preview, icon: avatarUrl(profileOf(x.from)) || '/art/app-icon/icon-192.png', tag: 'openfish-' + x.view.id })
            n.onclick = () => { window.focus(); open(); n.close() }
          } catch { /* some browsers only allow notifications from a service worker */ }
        }
      }
      if (!hidden && !x.visible) toast(t('{who}：{text}', { who: head, text: preview }), 'pet', open)
    })
    const vis = () => { if (!document.hidden) { set({ unread: 0 }); title() } }
    document.addEventListener('visibilitychange', vis)
    const offTitle = setInterval(title, 5000) // the pet's name can change
    return () => { off(); document.removeEventListener('visibilitychange', vis); clearInterval(offTitle) }
  }, [])
}

const DESKTOP_TABS: [Tab, string, IconName][] = [
  ['chat', tk('聊天'), 'chat'],
  ['feed', tk('动态'), 'heart'],
  ['memory', tk('记忆'), 'shell'],
  ['stats', tk('统计'), 'chart'],
  ['settings', tk('设置'), 'gear'],
]
const PHONE_TABS: [Tab, string, IconName][] = [
  ['chat', tk('聊天'), 'chat'],
  ['live', tk('心海'), 'spark'],
  ['feed', tk('动态'), 'heart'],
  ['memory', tk('记忆'), 'shell'],
  ['settings', tk('设置'), 'gear'],
]

function Toasts() {
  const toasts = useStore(s => s.toasts)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map(x => (
        <div key={x.id} className={'toast ' + x.kind}>
          {x.onClick ? <button type="button" className="toast-main" onClick={() => { x.onClick!(); dismissToast(x.id) }}>{x.text}</button> : <span className="toast-main">{x.text}</span>}
          <button type="button" className="toast-x" aria-label={t('关掉提示')} onClick={() => dismissToast(x.id)}><Icon name="close" size={16} /></button>
        </div>
      ))}
    </div>
  )
}

function Shell() {
  const desktop = useMedia('(min-width: 900px)')
  const kb = useViewport()
  const tab = useStore(s => s.tab)
  const profile = useStore(s => s.profile)
  const view = useStore(s => s.view)
  const unread = useStore(totalUnread)
  const asking = useStore(s => Object.values(s.per).some(p => p.approvals.some(a => !p.decided[a.id])))
  const liveOpen = useStore(s => s.liveOpen)
  const petId = useStore(s => s.petId)
  useAlerts()

  // 心海是唯一的角色：没有会话列表，桌面端始终开着她的聊天。
  useEffect(() => { if (desktop && !view) openPet(petId) }, [desktop, view])

  const shown: Tab = desktop && tab === 'live' ? 'chat' : tab
  const tabs = desktop ? DESKTOP_TABS : PHONE_TABS

  return (
    <div className={'app ' + (desktop ? 'desktop' : 'phone') + (kb ? ' kb' : '')}>
      <div className="shell-drag app-drag" aria-hidden="true" />
      <nav className="nav" aria-label={t('页面')}>
        {desktop && (
          <button type="button" className="nav-avatar-btn" onClick={() => set({ avatarPicker: true })} title={t('换头像')} aria-label={t('{name}的头像，点一下可以换', { name: petName(profile) })}>
            <Avatar profile={profile} size={44} className="nav-avatar" />
          </button>
        )}
        {tabs.map(([id, label, icon]) => (
          <button key={id} type="button" className={'nav-btn' + (shown === id || (!desktop && id === 'settings' && (shown === 'contact' || shown === 'stats')) ? ' on' : '')} aria-current={shown === id ? 'page' : undefined}
            onClick={() => set({ tab: id })}>
            <span className="nav-ic"><Icon name={icon} size={22} />{id === 'chat' && shown !== 'chat' && (unread > 0 || asking) && <i className="badge" aria-label={t('有新消息')} />}</span>
            <span>{t(label)}</span>
          </button>
        ))}
        {desktop && (
          <button type="button" className={'nav-btn nav-contact' + (shown === 'contact' ? ' on' : '')} aria-current={shown === 'contact' ? 'page' : undefined}
            onClick={() => set({ tab: 'contact' })} title={t('作者的 Bilibili 和 GitHub')}>
            <span className="nav-ic"><Icon name="mail" size={22} /></span><span>{t('联系作者')}</span>
          </button>
        )}
      </nav>
      <main className={'main tab-' + shown + (desktop && !liveOpen ? ' live-closed' : '')}>
        {shown === 'chat' && <Chat key={'p' + petId} showHeader={!desktop || !liveOpen} showActivity={!desktop || !liveOpen} />}
        {shown === 'chat' && desktop && liveOpen && <Live key={'live-' + petId} side />}
        {shown === 'live' && <Live key={'live-full-' + petId} side={false} />}
        {shown === 'feed' && <Feed />}
        {shown === 'memory' && <Memory />}
        {shown === 'settings' && <><Settings />{!desktop && <ContactEntry />}</>}
        {shown === 'stats' && <Stats />}
        {shown === 'contact' && <Contact phone={!desktop} />}
      </main>
      <Sheets />
      <AvatarDialog />
      <MobileConnectGate onConnected={() => void boot()} />
      <UpdateBanner />
      {/* 第五轮：进入主界面（ready 且主壳真正挂载）时的分时原声问候。只触发一次；顶部居中浮层不挡输入，
          真实 <audio> 常驻在 WelcomeGreeting 里（见 ui/WelcomeGreeting.tsx）。 */}
      <WelcomeGreeting />
      <Toasts />
    </div>
  )
}

export function App() {
  const phase = useStore(s => s.phase)
  const mobileMode = useMobileMode()
  const needConnect = isMobileApp() && mobileMode === 'unset'
  // 第五轮 · 启动画面：
  //   - 浏览器直连 / 无桌面壳（location.hash 不是 #kokomi-shell，也没有 window.openfishShell / data-shell="desktop"）：
  //     React 星轨（ConstellationSplash）完整实际运行约 10.7s，然后才挂载主界面并触发问候。
  //   - 桌面壳交接（k5-shell 的 loading.html 已经完整播过同一段 10.7s 星轨，主进程切入时把 URL 设为 …#kokomi-shell）：
  //     不再挂载 / 重播 React 星轨，也不等 10.7s；boot 的极短 loading 期间只铺一块纯深蓝底（.cs-handoff），
  //     boot 一完成立即挂载主界面、触发一次原声问候。window.__kokomiSplash 记录当前模式与时序，供验收读取。
  const [shellHandoff] = useState(() => bootSplashProbe())
  const [splashDone, setSplashDone] = useState(shellHandoff)
  useEffect(() => { void initMobileNotifications() }, [])
  useEffect(() => { if (!needConnect) void boot() }, [needConnect])
  useEffect(() => {
    if (shellHandoff || splashDone) return
    // 以 React 星轨挂载（首次提交）为起点；+60ms 的末帧余量保证 CSS 收束动画的最后一帧播完再卸载启动画面。
    const timer = window.setTimeout(() => {
      settleSplashProbe()
      setSplashDone(true)
    }, SPLASH_TOTAL_MS + SPLASH_UNMOUNT_GRACE_MS)
    return () => window.clearTimeout(timer)
  }, [shellHandoff, splashDone])
  if (needConnect) return <><ConnectScreen onConnected={() => void boot()} /><Toasts /></>
  if (shellHandoff) {
    // 桌面壳已经播完星轨：这里绝不挂载 ConstellationSplash；只在 boot 完成前铺一块没有星点/水印/文字的纯色底。
    if (phase === 'loading') return <div className="cs-handoff" aria-hidden="true" />
  } else if (phase === 'loading') {
    // 第三轮：普通启动 / 安装后首次启动只由这个 React <ConstellationSplash /> 播放星轨（与 Onboarding finishing 同一组件）。
    // 后端未就绪前一直显示星轨（CSS 播完后保持全亮静态画面）；已就绪（ready/onboard/key）时等 10.7s 收束完成（splashDone）再进入。
    return <ConstellationSplash />
  } else if (!splashDone && (phase === 'ready' || phase === 'onboard' || phase === 'key')) {
    return <ConstellationSplash />
  }
  if (phase === 'offline') return <><Offline /><MobileConnectGate onConnected={() => void boot()} /><Toasts /></>
  if (phase === 'pair') return <><Pair /><MobileConnectGate onConnected={() => void boot()} /><Toasts /></>
  if (phase === 'key') return <><KeyStep /><MobileConnectGate onConnected={() => void boot()} /><Toasts /></>
  if (phase === 'onboard') return <><Setup /><MobileConnectGate onConnected={() => void boot()} /><Toasts /></>
  return <Shell />
}
