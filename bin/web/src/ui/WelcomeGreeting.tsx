import { useEffect, useRef, useSyncExternalStore } from 'react'
import {
  GREETINGS, GREETING_FADE_MS, GREETING_FALLBACK_DISPLAY_MS, GREETING_HOLD_AFTER_END_MS, GREETING_VOLUME,
  greetingForTime, readGreetingMark, writeGreetingMark,
  type Greeting, type GreetingDebugStatus, type GreetingKey, type GreetingPhase,
} from './welcomeGreeting.ts'
import './welcome-greeting.css'
import { t } from '../i18n.ts'

/**
 * 第五轮 · 进入主界面时的分时原声问候（深蓝水纹玻璃字幕条，克制、不挡输入与消息）。
 *
 * 挂载位置：App.tsx 的 Shell（phase === 'ready' 且主壳真正出现时）根节点内，与 <Toasts /> 同层。
 * 行为（全部由模块级 runtime 驱动，React 只是它的视图）：
 *   1. 每次主窗口加载只在第一次进入主界面时问候一次：模块级 started + sessionStorage 键 kokomi.welcomeGreeting.v1。
 *      React StrictMode 双挂载 / 重渲染 / window 的 kokomi:tts-ready 刷新都不会重复触发或中断正在播放的问候；
 *      整页 reload 后 sessionStorage 里已有标记 → 不重播；新窗口/新进程的 sessionStorage 为空 → 重新问候。
 *   2. document.visibilityState === 'hidden'（例如 --hidden 静默启动）不外放、不显示；监听 visibilitychange，
 *      页面第一次变为可见时再触发一次。
 *   3. 按本地当前时间选 morning / noon / evening，用真实 <audio>（hidden，保留在 DOM）播放 public/audio/greetings/*.wav，
 *      volume 0.9、不循环、preload=auto、autoPlay=false（由代码调用 play()）。不调用 TTS、不请求后端、不写数据。
 *   4. play() 的同步异常与 Promise 拒绝、audio 的 error 事件都被捕获并如实记录到 window.__kokomiGreeting 与
 *      console.warn；音频失败不会阻塞 UI，字幕仍会温和地展示一会儿再淡出。
 *   5. 字幕随播放淡入；音频自然结束后继续停留 GREETING_HOLD_AFTER_END_MS(1.4s)，再用 GREETING_FADE_MS(0.6s) 淡出，
 *      合计音频结束后约 2.0s 才退场（浮层卸载）；<audio> 元素不卸载（currentTime 停在结尾），方便验收与调试。
 *
 * 验收挂点：
 *   - 浮层：<div class="wg-layer" role="status" aria-live="polite" aria-atomic="true" data-greeting-key="evening"
 *           data-greeting-state="entering|playing|holding|fading|blocked|error">，内含 .wg-title 与 .wg-line（原文）。
 *   - 音频：<audio hidden preload="auto" data-kokomi-greeting="evening" data-greeting-state="..." src="/audio/greetings/evening.wav">。
 *   - 调试：window.__kokomiGreeting（只读 getter）：key/title/transcript/src/phase/startedAt/endedAt/playError/mediaError/skipped/audio。
 */

export type { GreetingDebugStatus }

declare global {
  interface Window {
    /** 只读验收探针（第五轮）：欢迎问候的状态与真实播放的 audio 元素。 */
    __kokomiGreeting?: Readonly<GreetingDebugStatus>
  }
}

interface GreetingRuntime {
  /** 是否已经做过「本窗口要不要问候」的决策。 */
  armed: boolean
  /** 本页面生命周期里是否已经触发过问候（模块级防重；sessionStorage 负责跨 reload）。 */
  started: boolean
  key: GreetingKey | null
  phase: GreetingPhase
  startedAt: number | null
  endedAt: number | null
  playInvoked: boolean
  playError: string | null
  mediaError: string | null
  skipped: string | null
  audio: HTMLAudioElement | null
  timers: number[]
  stopWatchingVisibility: (() => void) | null
  probeInstalled: boolean
}

const runtime: GreetingRuntime = {
  armed: false, started: false, key: null, phase: 'idle', startedAt: null, endedAt: null,
  playInvoked: false, playError: null, mediaError: null, skipped: null, audio: null, timers: [], stopWatchingVisibility: null, probeInstalled: false,
}

const listeners = new Set<() => void>()

function makeSnapshot(): GreetingDebugStatus {
  const def = runtime.key ? GREETINGS[runtime.key] : null
  return Object.freeze({
    key: runtime.key,
    title: def?.title ?? null,
    transcript: def?.transcript ?? null,
    src: def?.src ?? null,
    phase: runtime.phase,
    startedAt: runtime.startedAt,
    endedAt: runtime.endedAt,
    playError: runtime.playError,
    mediaError: runtime.mediaError,
    skipped: runtime.skipped,
    audio: runtime.audio,
  })
}

let view: GreetingDebugStatus = makeSnapshot()

/** 更新 runtime 并通知 React 视图（以及把最新状态留在只读探针里）。 */
function emit(patch: Partial<GreetingRuntime>): void {
  Object.assign(runtime, patch)
  view = makeSnapshot()
  for (const l of [...listeners]) { try { l() } catch { /* a broken listener must not stop playback */ } }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function getSnapshot(): GreetingDebugStatus { return view }

function installGreetingProbe(): void {
  if (runtime.probeInstalled) return
  runtime.probeInstalled = true
  try {
    if (typeof window === 'undefined') return
    // getter：每次读取都反映最新状态（包括真实 <audio> 元素的 currentTime / paused / error / duration）。
    Object.defineProperty(window, '__kokomiGreeting', {
      configurable: true,
      enumerable: false,
      get: () => makeSnapshot(),
    })
  } catch { /* a locked-down page simply has no probe */ }
}

function schedule(fn: () => void, ms: number): void {
  const id = window.setTimeout(() => {
    runtime.timers = runtime.timers.filter((x) => x !== id)
    fn()
  }, ms)
  runtime.timers.push(id)
}

function isHidden(): boolean {
  try { return typeof document !== 'undefined' && document.visibilityState === 'hidden' } catch { return false }
}

/** 音频结束或失败后的退场：先停留 holdMs，再淡出 fadeMs，最后 phase='done'（浮层卸载，audio 保留）。 */
function scheduleExit(holdMs: number): void {
  schedule(() => {
    if (runtime.phase === 'done' || runtime.phase === 'fading') return
    emit({ phase: 'fading' })
    schedule(() => { emit({ phase: 'done' }) }, GREETING_FADE_MS)
  }, holdMs)
}

function describePlayError(e: unknown): string {
  if (e && typeof e === 'object') {
    const x = e as { name?: unknown; message?: unknown }
    const name = typeof x.name === 'string' && x.name ? x.name : 'Error'
    const message = typeof x.message === 'string' && x.message ? x.message : ''
    return message ? `${name}: ${message}` : name
  }
  return String(e)
}

function describeMediaError(a: HTMLAudioElement): string {
  const err = a.error
  if (!err) return 'MEDIA_ERR_UNKNOWN'
  const codes: Record<number, string> = {
    1: 'MEDIA_ERR_ABORTED', 2: 'MEDIA_ERR_NETWORK', 3: 'MEDIA_ERR_DECODE', 4: 'MEDIA_ERR_SRC_NOT_SUPPORTED',
  }
  const code = codes[err.code] || `MEDIA_ERR_${err.code}`
  return err.message ? `${code}: ${err.message}` : code
}

/** 真正开始一次问候：选当前时段的原声、写「本窗口已问候」标记、让 React 挂载 <audio> 与浮层。 */
function beginGreeting(): void {
  if (runtime.started) return
  runtime.started = true
  let def: Greeting
  try { def = greetingForTime(new Date()) } catch { def = GREETINGS.evening }
  // 先写 sessionStorage（写不进去也不抛错）：之后整页 reload 不会重播；同一页面由 runtime.started 兜底。
  writeGreetingMark(def.key)
  emit({
    key: def.key, phase: 'entering', startedAt: Date.now(), endedAt: null,
    playInvoked: false, playError: null, mediaError: null, skipped: null,
  })
}

function watchUntilVisible(): void {
  if (runtime.stopWatchingVisibility) return
  try {
    const onVisibility = () => {
      if (isHidden()) return
      runtime.stopWatchingVisibility?.()
      runtime.stopWatchingVisibility = null
      if (!runtime.started) beginGreeting()
    }
    document.addEventListener('visibilitychange', onVisibility)
    runtime.stopWatchingVisibility = () => { try { document.removeEventListener('visibilitychange', onVisibility) } catch { /* ignore */ } }
  } catch { /* no document: stay waiting-visible (nothing auto-plays) */ }
}

function armGreeting(): void {
  installGreetingProbe()
  if (runtime.armed) return // StrictMode 的第二次挂载 / 重挂载：不重复决策、不打断已在进行的播放
  runtime.armed = true
  if (runtime.started) return
  const marked = readGreetingMark()
  if (marked !== null) {
    // 同一窗口刚刚已经问候过（例如整页 reload）：只安静地标记完成，不挂载 audio、不显示浮层。
    emit({ phase: 'done', skipped: 'already-greeted-this-window' })
    return
  }
  if (isHidden()) {
    // 页面隐藏（如 --hidden 静默启动）：不自动外放，等第一次变为可见时再触发。
    emit({ phase: 'waiting-visible' })
    watchUntilVisible()
    return
  }
  beginGreeting()
}

function handlePlaying(): void {
  // 只有处于 entering 时才切到 playing；进入 holding / fading / done 后迟到的 playing 事件不会把状态倒回去。
  if (runtime.phase === 'entering') emit({ phase: 'playing' })
}

function handleEnded(): void {
  if (runtime.phase === 'done' || runtime.phase === 'fading' || runtime.phase === 'holding' || runtime.phase === 'error' || runtime.phase === 'blocked') return
  const endedAt = Date.now()
  emit({ phase: 'holding', endedAt })
  scheduleExit(GREETING_HOLD_AFTER_END_MS)
}

function handleMediaError(audio: HTMLAudioElement): void {
  const text = describeMediaError(audio)
  runtime.mediaError = text
  console.warn('[kokomi:greeting] 原声加载/播放出错：' + text)
  if (runtime.phase === 'entering' || runtime.phase === 'playing') {
    emit({ phase: 'error', mediaError: text })
    scheduleExit(GREETING_FALLBACK_DISPLAY_MS)
  }
}

function handlePlayRejected(e: unknown): void {
  const text = describePlayError(e)
  runtime.playError = text
  console.warn('[kokomi:greeting] 原声自动播放未能开始（play() 被拒绝）：' + text)
  if (runtime.phase === 'entering') {
    emit({ phase: 'blocked', playError: text })
    // 字幕仍然温和展示一段固定时间再淡出；绝不崩溃、不阻塞任何交互。
    scheduleExit(GREETING_FALLBACK_DISPLAY_MS)
  }
}

export function WelcomeGreeting() {
  const status = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const def = status.key ? GREETINGS[status.key] : null
  const key = status.key

  // 只在组件第一次挂载时做决策；runtime.armed 让 StrictMode 的二次 effect 成为无操作。
  useEffect(() => { armGreeting() }, [])

  // 当 <audio> 已经按当前时段的 src 挂进 DOM 后，调用一次 play()（真实元素、真实原声、不循环）。
  useEffect(() => {
    if (!key) return
    const a = audioRef.current
    if (!a) return
    runtime.audio = a
    try { a.volume = GREETING_VOLUME; a.loop = false } catch { /* volume may be readonly in odd environments */ }
    if (runtime.playInvoked) return // 重挂载 / 重新渲染：绝不二次 play()，绝不 seek 或暂停正在播放的音频
    runtime.playInvoked = true
    let p: Promise<void> | undefined
    try { p = a.play() } catch (e) { handlePlayRejected(e); return }
    if (p && typeof p.then === 'function') p.catch((e) => handlePlayRejected(e))
  }, [key])

  // 无论是否还有浮层，只要这个窗口触发过问候就保留真实的 <audio>（ended 后也不卸载）。
  const audio = def && key ? (
    <audio
      ref={audioRef}
      className="wg-audio"
      data-kokomi-greeting={key}
      data-greeting-state={status.phase}
      data-greeting-started-at={status.startedAt ?? undefined}
      src={def.src}
      preload="auto"
      autoPlay={false}
      hidden
      onPlaying={handlePlaying}
      onEnded={handleEnded}
      onError={(e) => handleMediaError(e.currentTarget)}
    />
  ) : null

  const overlayVisible = !!def && !!key && status.phase !== 'done' && status.phase !== 'idle' && status.phase !== 'waiting-visible'

  return (
    <>
      {overlayVisible && def && key && (
        <div
          className="wg-layer"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-greeting-key={key}
          data-greeting-state={status.phase}
          data-greeting-title={def.title}
        >
          <div className="wg-card">
            <span className="wg-spark wg-spark-a" aria-hidden="true" />
            <span className="wg-spark wg-spark-b" aria-hidden="true" />
            <span className="wg-emblem" aria-hidden="true">
              <svg viewBox="0 0 36 36" width="30" height="30" focusable="false">
                <path d="M18 1.8c1.1 8.6 3 10.6 9.2 12.3 2 .55 4.3.95 6.9 1.15-8.4 1.2-11.4 2.5-13.3 6.1-1.2 2.3-1.9 5.8-2.8 12.8-1.1-9.3-2.4-12.7-6.2-15.2-2.3-1.5-5.3-2.4-10.5-2.9 8.4-1.2 11.4-2.6 13.3-6.1C15.8 7.8 16.6 5.2 18 1.8Z" fill="currentColor" />
                <circle cx="27.6" cy="27.8" r="1.7" fill="currentColor" opacity=".85" />
                <circle cx="8.2" cy="9" r="1.15" fill="currentColor" opacity=".7" />
              </svg>
            </span>
            <span className="wg-copy">
              <span className="wg-title">{t(def.title)}</span>
              <span className="wg-line">{def.transcript}</span>
            </span>
            <span className="wg-ripple" aria-hidden="true" />
          </div>
        </div>
      )}
      {audio}
    </>
  )
}

// 模块加载时就装好只读探针（比第一次 arm 更早），这样验收脚本任何时刻读 window.__kokomiGreeting 都有稳定形状。
if (typeof window !== 'undefined') installGreetingProbe()
