import { useSyncExternalStore } from 'react'
import { resolveLanAssetUrl } from '../mobile/lan-url.ts'

/**
 * Kokomi voice player (browser side, local only).
 *
 * One <audio> element for the whole app: manual "朗读" always wins and interrupts,
 * auto-read queues her fresh replies and plays them one after another.
 *
 * With auto-read on, a fresh bubble is held back until its TTS is ready: nothing of it is
 * shown while the loopback speech service synthesizes the WAV. The moment the audio really
 * starts playing, the bubble appears and is typed out one grapheme at a time alongside the
 * voice. Every WAV response begins with VOICE_PREROLL_MS of digital silence (prepended by the
 * local server so the audio device's startup delay cannot swallow the first syllable); the
 * first grapheme waits for that buffer and then appears with the first audible voice.
 * A stop, a synthesis failure, or turning auto-read off reveals the full text at once,
 * so a message can never stay hidden behind a failed/slow synthesis.
 * Nothing is auto-spoken on page load: the current history is taken as the baseline.
 * Keep VOICE_MAX_CHARS in sync with the server-side cap in src/core/kokomi-voice.ts.
 */
export const VOICE_MAX_CHARS = 600

export type VoiceStatus = 'idle' | 'loading' | 'playing' | 'error'

export interface VoicePlayerState {
  currentId: string | null
  status: VoiceStatus
  autoRead: boolean
  ttsAvailable: boolean
  ready: boolean
  queued: number
  /** Fresh bubbles currently held back while their speech is being prepared. */
  preparing: number
  /** Increments whenever the held-back set or the typewriter progress changes (drives timeline scroll). */
  revealTick: number
}

export interface VoiceMessageLike { id: string; role: string; text: string; local?: boolean | 'sending' | 'failed' }
interface VoiceItem { id: string; petId: string }
interface RevealEntry {
  /** The complete bubble split into user-perceived characters (graphemes), including spaces/newlines. */
  units: string[]
  shown: number
  phase: 'preparing' | 'revealing'
  timer: ReturnType<typeof setInterval> | null
  /** Timer waiting out the WAV's leading silent buffer before the first grapheme appears. */
  startTimer: ReturnType<typeof setTimeout> | null
  intervalMs: number
}

let state: VoicePlayerState = { currentId: null, status: 'idle', autoRead: false, ttsAvailable: false, ready: false, queued: 0, preparing: 0, revealTick: 0 }
let audio: HTMLAudioElement | null = null
let queue: VoiceItem[] = []
let attempt = 0
let initStarted = false
let activePet: string | null = null
let baselined = false
let lastTailId: string | null = null
const reveals = new Map<string, RevealEntry>()
const prefetched = new Set<string>()
const listeners = new Set<() => void>()
/** A short breath between consecutive bubbles of one auto-read reply. */
export const VOICE_QUEUE_GAP_MS = 450
/** Typewriter pacing bounds, in milliseconds per grapheme. The pace follows the actual WAV duration. */
export const VOICE_REVEAL_MIN_MS = 24
export const VOICE_REVEAL_MAX_MS = 450
export const VOICE_REVEAL_DEFAULT_MS = 90
/**
 * Every heart voice response (greeting WAV and TTS) starts with this much digital silence prepended by the local
 * server (bin/src/core/audio-preroll.ts: AUDIO_PREROLL_MS — keep the two numbers equal). The audio device's
 * startup delay consumes that buffer instead of the first syllable; the first grapheme waits for it so text and
 * audible voice still begin together.
 */
export const VOICE_PREROLL_MS = 400
let gapTimer: ReturnType<typeof setTimeout> | null = null

function clearGapTimer() {
  if (gapTimer !== null) {
    clearTimeout(gapTimer)
    gapTimer = null
  }
}

function preparingCount(): number {
  let n = 0
  for (const r of reveals.values()) if (r.phase === 'preparing') n += 1
  return n
}

function emit(patch: Partial<VoicePlayerState> = {}) {
  state = { ...state, ...patch, queued: queue.length, preparing: preparingCount() }
  for (const l of [...listeners]) l()
}

export function subscribeVoice(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function getVoiceSnapshot(): VoicePlayerState { return state }
export function useVoiceState(): VoicePlayerState {
  return useSyncExternalStore(subscribeVoice, getVoiceSnapshot, getVoiceSnapshot)
}
export function voiceEligible(text: string): boolean {
  const n = Array.from(text.trim()).length
  return n > 0 && n <= VOICE_MAX_CHARS
}

const graphemeSegmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl
  ? new Intl.Segmenter('zh', { granularity: 'grapheme' })
  : null

/** Split text the way a reader sees it: a CJK character, a Latin letter, or one whole emoji cluster. */
export function voiceGraphemes(text: string): string[] {
  if (!graphemeSegmenter) return Array.from(text)
  return Array.from(graphemeSegmenter.segment(text), s => s.segment)
}

function clearRevealTimer(r: RevealEntry) {
  if (r.timer !== null) {
    clearInterval(r.timer)
    r.timer = null
  }
  if (r.startTimer !== null) {
    clearTimeout(r.startTimer)
    r.startTimer = null
  }
}

function emitReveal() {
  emit({ revealTick: state.revealTick + 1 })
}

/**
 * Hold a fresh bubble back before its speech exists. It stays invisible (`phase: 'preparing'`)
 * until the audio element actually fires "playing"; later reveal operations only affect this map.
 */
function beginAutoReveal(item: VoiceItem, text: string) {
  if (reveals.has(item.id)) return
  reveals.set(item.id, {
    units: voiceGraphemes(text),
    shown: 0,
    phase: 'preparing',
    timer: null,
    startTimer: null,
    intervalMs: VOICE_REVEAL_DEFAULT_MS,
  })
  emitReveal()
}

/**
 * Called the moment the audio element fires playing. The response begins with VOICE_PREROLL_MS of silence
 * (server-side head buffer that absorbs the audio device's startup delay), so the first grapheme waits for that
 * buffer to pass; the first audible voice and the first grapheme then appear together.
 */
function queueRevealStart(id: string, durationSec: number) {
  const r = reveals.get(id)
  if (!r || r.phase !== 'preparing' || r.startTimer !== null) return
  const totalSec = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0
  const audibleSec = Math.max(0, totalSec - VOICE_PREROLL_MS / 1000)
  r.startTimer = setTimeout(() => {
    r.startTimer = null
    beginRevealPlayback(id, audibleSec)
  }, VOICE_PREROLL_MS)
}

/** Called after the silent head buffer has passed: the first grapheme appears with the first audible sound. */
function beginRevealPlayback(id: string, durationSec: number) {
  const r = reveals.get(id)
  if (!r || r.phase !== 'preparing') return
  if (r.units.length <= 1) {
    completeReveal(id)
    return
  }
  r.phase = 'revealing'
  r.shown = 1
  const perGrapheme = Number.isFinite(durationSec) && durationSec > 0
    ? (durationSec * 1000) / r.units.length
    : VOICE_REVEAL_DEFAULT_MS
  r.intervalMs = Math.min(VOICE_REVEAL_MAX_MS, Math.max(VOICE_REVEAL_MIN_MS, perGrapheme))
  r.timer = setInterval(() => advanceReveal(id), r.intervalMs)
  emitReveal()
}

function advanceReveal(id: string) {
  const r = reveals.get(id)
  if (!r || r.phase !== 'revealing') return
  r.shown += 1
  if (r.shown >= r.units.length) completeReveal(id)
  else emitReveal()
}

/** Finish one bubble's animation immediately (audio ended or playback was stopped). */
function completeReveal(id: string) {
  const r = reveals.get(id)
  if (!r) return
  clearRevealTimer(r)
  reveals.delete(id)
  emitReveal()
}

/** Reveal every held-back / half-typed bubble at once (stop, failure, auto-read off, list replaced). */
function completeAllReveals() {
  if (reveals.size === 0) return
  for (const r of reveals.values()) clearRevealTimer(r)
  reveals.clear()
  emitReveal()
}

/**
 * Text a bubble should render right now: '' while its speech is still being prepared, a growing
 * prefix while it is typed out alongside the voice, and the full original text in every other case.
 */
export function voiceDisplayText(id: string, fullText: string): string {
  const r = reveals.get(id)
  if (!r) return fullText
  if (r.phase === 'preparing') return ''
  return r.shown >= r.units.length ? fullText : r.units.slice(0, r.shown).join('')
}

/** True while a fresh bubble is withheld from the timeline, waiting for its TTS to finish. */
export function isVoiceHidden(id: string): boolean {
  return reveals.get(id)?.phase === 'preparing'
}

function voiceUrl(item: VoiceItem): string {
  const path = '/api/voice/' + encodeURIComponent(item.id) + '?pet=' + encodeURIComponent(item.petId)
  // 手机连接 Windows 版时：语音由 Windows 的 TTS 模型合成，音频从电脑 /api/voice/<id> 传送到手机播放。
  // resolveLanAssetUrl 会在 LAN 模式下把这里解析成 http://<电脑>:5211/api/voice/<id>?pet=...&token=...；
  // 桌面/浏览器保持相对同源 URL。手机上不存在本地 TTS，也不使用浏览器语音合成。
  return resolveLanAssetUrl(path)
}

/**
 * Warm the local WAV cache for replies waiting behind the one being spoken. The tts_server
 * queues requests, so starting the next synthesis during the current playback hides most of
 * the wait without delaying the voice that is already playing. Failures are ignored here;
 * the real <audio> request reports its own error.
 */
function prefetchVoice(item: VoiceItem) {
  if (prefetched.has(item.id)) return
  prefetched.add(item.id)
  try {
    void fetch(voiceUrl(item), { credentials: 'same-origin', cache: 'no-store' })
      .then(r => (r.ok ? r.arrayBuffer() : null))
      .catch(() => { /* the playback request will surface the failure */ })
  } catch { /* fetch unavailable */ }
}

function prefetchQueued() {
  if (!state.autoRead || !state.ttsAvailable) return
  for (const q of queue) prefetchVoice(q)
}

/** Stop the current speech and drop anything queued; anything half-typed or held back is shown in full. */
export function stopVoice() {
  attempt += 1
  clearGapTimer()
  queue = []
  if (audio) {
    audio.onended = null
    audio.onerror = null
    audio.onplaying = null
    try { audio.pause() } catch { /* not loaded yet */ }
    try { audio.currentTime = 0 } catch { /* not loaded yet */ }
  }
  completeAllReveals()
  if (state.currentId !== null || state.status !== 'idle' || state.queued !== 0 || state.preparing !== 0) {
    emit({ currentId: null, status: 'idle' })
  }
}

function failVoice(id: string) {
  clearGapTimer()
  queue = []
  // Never leave a reply hidden (or half typed) because its speech could not be prepared/played.
  completeAllReveals()
  emit({ currentId: id, status: 'error' })
}

function startVoice(item: VoiceItem) {
  const my = ++attempt
  clearGapTimer()
  if (!audio) audio = new Audio()
  const a = audio
  a.onended = null
  a.onerror = null
  a.onplaying = null
  try { a.pause() } catch { /* ignore */ }
  // Both the "playing" event and the play() promise report that audio really started.
  // Whichever fires first schedules the typewriter after the silent head buffer; queueRevealStart is idempotent.
  const markPlaying = () => {
    if (my !== attempt) return
    if (state.status !== 'playing') emit({ status: 'playing' })
    queueRevealStart(item.id, a.duration)
    // Speech for the current bubble is now decoding locally; warm the cache for those waiting behind it.
    prefetchQueued()
  }
  a.onplaying = markPlaying
  a.onended = () => {
    if (my !== attempt) return
    completeReveal(item.id)
    if (!queue.length) { emit({ currentId: null, status: 'idle' }); return }
    // Her replies often arrive as several bubbles. Keep the finished bubble active
    // for a short breath, then start the next queued one. If auto-read is switched off
    // or the queue is stopped during the gap, the timer is cleared or finds nothing.
    gapTimer = setTimeout(() => {
      gapTimer = null
      if (my !== attempt) return
      const next = queue.shift()
      if (next) startVoice(next)
      else emit({ currentId: null, status: 'idle' })
    }, VOICE_QUEUE_GAP_MS)
  }
  a.onerror = () => { if (my === attempt) failVoice(item.id) }
  a.src = voiceUrl(item)
  emit({ currentId: item.id, status: 'loading' })
  let p: Promise<void> | undefined
  try { p = a.play() } catch { if (my === attempt) failVoice(item.id); return }
  if (p && typeof p.then === 'function') {
    p.then(markPlaying).catch((err: unknown) => {
      if (my !== attempt) return
      // A pause()/src switch rejects an in-flight play() with AbortError; only real playback failures count.
      const name = err && typeof err === 'object' ? (err as { name?: string }).name : ''
      if (name === 'AbortError') return
      failVoice(item.id)
    })
  }
}

/**
 * The single "朗读 / 停止 / 重试" button action. Pressing another bubble interrupts
 * the current one; pressing the active bubble while loading or playing stops it.
 */
export function toggleVoice(id: string, petId: string) {
  // A manual read always wins: release any auto-read bubbles that are still waiting or being typed.
  queue = []
  completeAllReveals()
  if (state.currentId === id) {
    if (state.status === 'playing' || state.status === 'loading') { stopVoice(); return }
    if (state.status === 'error') { startVoice({ id, petId }); return }
  }
  startVoice({ id, petId })
}

/**
 * Auto-read one fresh, eligible pet bubble.
 * The bubble is withheld immediately; its synthesis begins at once when the player is free,
 * or when its turn comes in the queue. Playback + typewriter start together on "playing".
 * If the queue is full the bubble is simply shown normally instead of being held back.
 */
function queueAutoReply(item: VoiceItem, text: string) {
  if (state.currentId === item.id || queue.some(q => q.id === item.id) || reveals.has(item.id)) return
  if (state.status === 'idle' || state.status === 'error') {
    queue = []
    beginAutoReveal(item, text)
    startVoice(item)
    return
  }
  if (queue.length >= 20) return
  beginAutoReveal(item, text)
  queue.push(item)
  emit()
  if (state.status === 'playing') prefetchQueued()
}

/** Read the current server-side voice preferences once when the chat mounts. */
export function ensureVoiceInit() {
  if (initStarted) return
  initStarted = true
  void loadVoiceConfig()
}

interface VoiceConfigReply { autoRead: boolean; enabled: boolean; available: boolean }

/** One read of `/api/voice/settings`; null when the server could not be reached / did not answer like a voice-capable server. */
async function fetchVoiceConfig(): Promise<VoiceConfigReply | null> {
  try {
    const r = await fetch('/api/voice/settings', { credentials: 'same-origin', cache: 'no-store' })
    if (!r.ok) return null
    const j = await r.json() as { settings?: { autoRead?: unknown }; tts?: { enabled?: unknown; available?: unknown } }
    const enabled = j.tts?.enabled !== false
    return { autoRead: j.settings?.autoRead === true, enabled, available: enabled && j.tts?.available === true }
  } catch {
    return null
  }
}

/** Re-read `/api/voice/settings`; used at start-up and by the settings panel. */
export async function loadVoiceConfig(): Promise<void> {
  const r = await fetchVoiceConfig()
  if (!r) {
    // First probe failed (web-only build / no TTS): behave like before and stay unavailable.
    // If the voice controls were already up, a single failed refresh must never take them down.
    if (!state.ready) emit({ ready: true, ttsAvailable: false })
    return
  }
  applyVoiceConfig(r.autoRead, r.available)
}

// ---------------------------------------------------------------------------
// 第五轮：本地 TTS 延后就绪协议（桌面壳不再整页 reload）
//
// 桌面主进程在页面已经显示、而本地 TTS 后来才就绪时派发 window 的 CustomEvent('kokomi:tts-ready')。
// 这里收到后重新读取 /api/voice/settings，更新 autoRead 与 ttsAvailable：
//   - Chat 里每条她的话泡下的「朗读」按钮（VoicePlay：voice.ready && voice.ttsAvailable）随之自动出现/可用，
//     与旧版整页刷新后再初始化一次的效果相同；
//   - 不调用 location.reload()、不重新触发欢迎问候、不打断正在播放的原声或合成语音；
//   - 不触发任何自动朗读队列（applyVoiceConfig 只更新状态，新消息的基线判定仍由 voiceSyncMessages 负责）。
// 首次加载（ensureVoiceInit → loadVoiceConfig）与这个推送互为补充：事件早到也能刷新，晚到也能刷新。
// ---------------------------------------------------------------------------

/** 桌面壳在本地 TTS 就绪时派发的事件名（window.dispatchEvent(new CustomEvent('kokomi:tts-ready'))）。 */
export const TTS_READY_EVENT = 'kokomi:tts-ready'
/** 收到事件后读取语音设置的尝试时刻（ms，相对收到事件）：先立即读，若服务刚起还没报可用，再晚一点读两次。 */
export const TTS_READY_RETRY_DELAYS_MS: readonly number[] = [0, 700, 1600]

let ttsRefreshToken = 0
let ttsBridgeDispose: (() => void) | null = null
let ttsRefreshLast: { at: number; reason: string; ok: boolean; enabled: boolean; available: boolean } | null = null

const waitMs = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

/**
 * Re-read the voice settings after the shell reports that local TTS became ready.
 * Retries a couple of times only while the server says "enabled but not available yet".
 */
export async function refreshVoiceStatusFromTtsReady(reason: string = TTS_READY_EVENT): Promise<void> {
  const token = ++ttsRefreshToken
  for (let attempt = 0; attempt < TTS_READY_RETRY_DELAYS_MS.length; attempt++) {
    const delay = TTS_READY_RETRY_DELAYS_MS[attempt]
    if (delay > 0) await waitMs(delay)
    if (token !== ttsRefreshToken) return // a newer refresh (or dispose) took over
    const r = await fetchVoiceConfig()
    if (token !== ttsRefreshToken) return
    ttsRefreshLast = { at: Date.now(), reason, ok: r !== null, enabled: r?.enabled ?? false, available: r?.available ?? false }
    if (!r) {
      if (attempt === TTS_READY_RETRY_DELAYS_MS.length - 1 && !state.ready) emit({ ready: true, ttsAvailable: false })
      continue
    }
    applyVoiceConfig(r.autoRead, r.available)
    if (r.available || !r.enabled) return // ready, or explicitly switched off (KOKOMI_TTS=0): nothing more to wait for
  }
}

/** Read-only diagnostics for the last TTS-ready refresh (null until the first event arrives). */
export const lastVoiceRefresh = () => ttsRefreshLast

/**
 * Install the `kokomi:tts-ready` listener on window exactly once (called from main.tsx at page start, independent of React
 * StrictMode / Chat mounting). Returns the disposer; HMR and tests call it to remove the exact handler again.
 */
export function installTtsReadyBridge(): () => void {
  if (ttsBridgeDispose) return ttsBridgeDispose
  if (typeof window === 'undefined') return () => {}
  const onTtsReady = () => { void refreshVoiceStatusFromTtsReady(TTS_READY_EVENT) }
  window.addEventListener(TTS_READY_EVENT, onTtsReady)
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    window.removeEventListener(TTS_READY_EVENT, onTtsReady)
    if (ttsBridgeDispose === dispose) ttsBridgeDispose = null
    ttsRefreshToken += 1 // let an in-flight retry loop stop quietly
  }
  ttsBridgeDispose = dispose
  return dispose
}

/** Called after the voice settings save / refresh, or when local TTS becomes ready, so the chat follows immediately. */
export function applyVoiceConfig(autoRead: boolean, ttsAvailable: boolean) {
  // Turning auto-read off (or losing local TTS) must never leave a reply hidden or half typed.
  // If it was only waiting for synthesis, abort that wait too so it cannot start after being switched off.
  // A reply already being spoken may finish its audio; only its text is released in full right away.
  if (!autoRead || !ttsAvailable) {
    const autoLoading = state.currentId !== null && state.status === 'loading' && reveals.has(state.currentId)
    queue = []
    if (autoLoading) stopVoice()
    else completeAllReveals()
  }
  emit({ autoRead, ttsAvailable, ready: true })
}

/**
 * Called from Chat on every store change. Only pet bubbles that arrive after the
 * loaded baseline are considered; older history loaded by "loadOlder" is ignored.
 */
export function voiceSyncMessages(petId: string, messages: VoiceMessageLike[], loaded: boolean) {
  if (activePet !== petId) {
    stopVoice()
    activePet = petId
    baselined = false
    lastTailId = null
  }
  if (!loaded) return
  if (!baselined) {
    baselined = true
    lastTailId = messages.length ? messages[messages.length - 1].id : null
    return
  }
  const tailIndex = lastTailId ? messages.findIndex(m => m.id === lastTailId) : -1
  if (lastTailId && tailIndex < 0) {
    // The list was replaced (reloaded or cleared): treat what is there now as history.
    stopVoice()
    lastTailId = messages.length ? messages[messages.length - 1].id : null
    return
  }
  const fresh = messages.slice(tailIndex >= 0 ? tailIndex + 1 : 0)
    .filter(m => m.role === 'pet' && !m.local && voiceEligible(m.text))
  lastTailId = messages.length ? messages[messages.length - 1].id : null
  if (!state.ready || !state.ttsAvailable || !state.autoRead) return
  for (const m of fresh) queueAutoReply({ id: m.id, petId }, m.text)
}
