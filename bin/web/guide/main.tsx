import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ConstellationSplash } from '../src/ui/ConstellationSplash.tsx'
import './guide.css'

/**
 * 心海安装/卸载引导页（WebView2 宿主 KokomiGuide.exe 加载；与 Electron 启动/Onboarding finishing 共用
 * src/ui/ConstellationSplash.tsx + constellation-splash.css + constellationTimeline.ts）。
 *
 * 安装：全灭命之座 +「心海很想你…」→ 点击字幕 → 同风格两个选项「马上回去」「再等等…」
 *   - 再等等… → 通知宿主写 reject，NSIS 安装器退出（不安装）
 *   - 马上回去 → 正向星轨动画（透明背景）约 10.7s，文字「正在前往海祇岛…」→ 等待文案「正在前往秘密基地…」直到宿主发 done →「回到了秘密基地…」→ 渐隐。
 * 卸载：全亮命之座 +「心海想你留在她身边…」→ 点击字幕 →「离开」「留下」
 *   - 留下 → 退出（不卸载）
 *   - 离开 → 反向熄灭星轨动画约 10.7s，文字「与心海告别…」→ 等待文案「正在离开海祇岛…」直到宿主发 done →「重新踏上旅途…」→ 渐隐。
 *
 * 与宿主 KokomiGuide.exe 的消息（window.chrome.webview.postMessage / message 事件）：
 *   页面 → 宿主: { type:'ready' }  { type:'choose', accept:boolean }
 *   宿主 → 页面: { type:'state', phase:'waiting'|'done'|'error', message?:string }
 */

type Mode = 'install' | 'uninstall'
type Phase = 'idle' | 'choose' | 'running' | 'waiting' | 'done' | 'closing' | 'error'

const MODE: Mode = new URLSearchParams(location.search).get('mode') === 'uninstall' ? 'uninstall' : 'install'
const SPLASH_TOTAL_MS = 10700

const COPY: Record<Mode, {
  idle: string; run: string; wait: string; done: string; yes: string; no: string; err: string
  dialog: string
}> = {
  install: {
    idle: '心海很想你…',
    run: '正在前往海祇岛…',
    wait: '正在前往秘密基地…',
    done: '回到了秘密基地…',
    yes: '马上回去',
    no: '再等等…',
    err: '世界之外的力量阻止了你，请退出后重新安装。',
    dialog: '想回海祇岛看看了，要现在回去吗？',
  },
  uninstall: {
    idle: '心海想你留在她身边…',
    run: '与心海告别…',
    wait: '正在离开海祇岛…',
    done: '重新踏上旅途…',
    yes: '离开',
    no: '留下',
    err: '世界之外的力量让你无法离开心海了，再试试？',
    dialog: '还是要离开吗？',
  },
}

interface WebViewHost { postMessage: (message: unknown) => void; addEventListener: (type: 'message', handler: (e: { data: unknown }) => void) => void }
function host(): WebViewHost | undefined {
  const w = window as unknown as { chrome?: { webview?: WebViewHost } }
  return w.chrome && w.chrome.webview
}
function send(message: unknown) {
  try { host()?.postMessage(message) } catch { /* 浏览器直接预览时没有宿主 */ }
}

function App() {
  const [phase, setPhase] = useState<Phase>('idle')
  const [errorText, setErrorText] = useState('')
  const phaseRef = useRef<Phase>('idle')
  phaseRef.current = phase
  const t = COPY[MODE]

  useEffect(() => {
    send({ type: 'ready' })
    const hv = host()
    if (!hv || typeof hv.addEventListener !== 'function') return
    const onMessage = (e: { data: unknown }) => {
      let msg: unknown = e.data
      if (typeof msg === 'string') { try { msg = JSON.parse(msg) } catch { return } }
      if (!msg || typeof msg !== 'object') return
      const m = msg as { type?: unknown; phase?: unknown; message?: unknown }
      if (m.type !== 'state') return
      if (m.phase === 'done') {
        setPhase(p => (p === 'closing' ? p : 'done'))
      } else if (m.phase === 'error') {
        setErrorText(typeof m.message === 'string' ? m.message : '')
        setPhase('error')
      } else if (m.phase === 'waiting') {
        setPhase(p => (p === 'running' ? 'waiting' : p))
      }
    }
    hv.addEventListener('message', onMessage)
    return () => { /* WebView2 keeps the handler for the page's lifetime; page is unloaded with the window. */ }
  }, [])

  // 动画自然播完（10.7s）后切换到等待文案；保持同一个 <ConstellationSplash /> 实例（不重播动画），直到宿主发 done。
  useEffect(() => {
    if (phase !== 'running') return
    const timer = window.setTimeout(() => {
      setPhase(p => (p === 'running' ? 'waiting' : p))
    }, SPLASH_TOTAL_MS)
    return () => window.clearTimeout(timer)
  }, [phase])

  // 宿主发 done 后：先显示完成态文案，再整体渐隐（宿主随后隐藏窗口并自动启动新安装的应用 / 退出）。
  useEffect(() => {
    if (phase !== 'done') return
    const timer = window.setTimeout(() => setPhase('closing'), 720)
    return () => window.clearTimeout(timer)
  }, [phase])

  const openChoices = useCallback(() => {
    setPhase(p => (p === 'idle' ? 'choose' : p))
  }, [])
  const accept = useCallback(() => {
    if (phaseRef.current !== 'choose') return
    setPhase('running')
    send({ type: 'choose', accept: true })
  }, [])
  const reject = useCallback(() => {
    if (phaseRef.current === 'closing') return
    send({ type: 'choose', accept: false })
    setPhase('closing')
  }, [])

  // 键盘：在选项弹层里 Left/Right 切换焦点、Enter/Space 由按钮原生处理、Esc 等同「本次拒绝」。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && phaseRef.current === 'choose') { e.preventDefault(); reject() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [reject])

  const playing = phase === 'running' || phase === 'waiting' || phase === 'done' || phase === 'closing'
  const caption = phase === 'idle' || phase === 'choose' ? t.idle
    : phase === 'running' ? t.run
      : phase === 'waiting' ? t.wait
        : phase === 'done' || phase === 'closing' ? t.done
          : t.err
  const interactive = phase === 'idle'

  return (
    <div className={'guide-root' + (phase === 'closing' ? ' guide-closing' : '')} data-mode={MODE} data-phase={phase} aria-label="心海引导">
      {/* 同一套 React 星轨：安装/卸载的 idle、running、waiting 全部复用 ConstellationSplash 组件本身 */}
      {MODE === 'install' ? (
        playing
          ? <div className="guide-scene guide-run" key="running"><ConstellationSplash key="run" caption="" variant="run" /></div>
          : <div className="guide-scene guide-idle" key="idle"><ConstellationSplash key="idle" caption="" variant="idle" /></div>
      ) : (
        playing
          ? <div className="guide-scene guide-reverse" key="reverse"><ConstellationSplash key="reverse" caption="" variant="reverse" /></div>
          : <div className="guide-scene guide-lit" key="lit"><ConstellationSplash key="lit" caption="" variant="lit" /></div>
      )}

      <div className="guide-foot">
        {interactive ? (
          <button type="button" className="guide-caption guide-caption-btn" data-guide-action="caption" onClick={openChoices} aria-haspopup="dialog">
            <span>{caption}</span>
          </button>
        ) : (
          <p className={'guide-caption' + ((phase === 'waiting') ? ' guide-caption-wait' : '')} role="status" aria-live="polite">
            <span>{caption}</span>
          </p>
        )}
        {(phase === 'waiting' || phase === 'closing') && (
          <div className="guide-dots" aria-hidden="true"><i /><i /><i /></div>
        )}

        {phase === 'choose' && (
          <div className="guide-choices" role="dialog" aria-modal="true" aria-label={t.dialog} data-guide-dialog>
            <p className="guide-ask">{t.dialog}</p>
            <div className="guide-choice-row">
              <button type="button" className="guide-btn primary" data-guide-action="accept" onClick={accept} autoFocus>{t.yes}</button>
              <button type="button" className="guide-btn ghost" data-guide-action="reject" onClick={reject}>{t.no}</button>
            </div>
          </div>
        )}

        {phase === 'error' && (
          <div className="guide-choices" role="alertdialog" aria-modal="true" aria-label={errorText || t.err}>
            <p className="guide-ask">{errorText || t.err}</p>
            <div className="guide-choice-row">
              <button type="button" className="guide-btn ghost" data-guide-action="reject" onClick={reject}>退出</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
