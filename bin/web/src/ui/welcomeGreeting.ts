/**
 * 第五轮 · 进入主界面时的分时问候（纯数据 + 纯函数；没有 DOM / React / 网络依赖，方便 Node 单测与根端读取）。
 *
 * 规则（本机当前时间，按分钟取值）：
 *   05:00–11:29 → morning  「早上好」 / audio/greetings/morning.wav
 *   11:30–17:59 → noon     「中午好」 / audio/greetings/noon.wav
 *   18:00–04:59 → evening  「晚上好」 / audio/greetings/evening.wav
 *
 * 语音是游戏内的心海原声（resources/voices 里按官方语音索引确认的三段问候，48kHz 单声道 16-bit WAV），
 * 不是 TTS、不经过后端、不写任何数据。字幕逐字采用这三段语音的原文：
 *   - 中午这条游戏语音的原文是「下午的作战方案要进行一些修正，这样可以保证更高的效率。」，说的不是字面的“中午好”；
 *     所以界面标题用「中午好」，下面的原声字幕用语音原文，二者不要互相改写。
 * 映射与校验见 artifacts/voice/kokomi-e2e/r5/greeting-map.json。
 */

import { tk } from '../../../src/i18n/index.ts'

export type GreetingKey = 'morning' | 'noon' | 'evening'

export interface Greeting {
  /** 稳定的时段键：morning / noon / evening（同时是音频文件名、浮层 data-greeting-key 与 audio data-kokomi-greeting 的值）。 */
  readonly key: GreetingKey
  /** 界面上克制的时段标题。 */
  readonly title: string
  /** 游戏原声的原文转写（与听到的语音一致）。 */
  readonly transcript: string
  /** 前端 public 下的原声 WAV（原样引用，不复制、不转码、不合成）。 */
  readonly src: string
  /** 该时段覆盖的本地时间（仅用于说明/展示）。 */
  readonly hours: string
}

/** 问候浮层的挂载状态（WelcomeGreeting.tsx 使用；字符串同时写到 data-greeting-state）。 */
export type GreetingPhase =
  | 'idle' // 尚未决定
  | 'waiting-visible' // 页面隐藏（如 --hidden 静默启动）：不自动外放，等 visibilitychange
  | 'entering' // 浮层淡入，已发起 audio.play()
  | 'playing' // 音频正在播放（playing 事件已到）
  | 'holding' // 音频自然结束，字幕继续安静停留约 1.4s
  | 'fading' // 字幕淡出中（约 0.6s）
  | 'done' // 浮层已卸载；<audio> 仍留在 DOM（currentTime 停在结尾）
  | 'blocked' // play() 被拒绝（如自动播放策略）：已如实记录，字幕短暂展示后淡出
  | 'error' // 音频加载/解码失败：已如实记录，不崩溃

/**
 * window.__kokomiGreeting 与 DOM data-* 属性对应的只读状态快照（WelcomeGreeting.tsx 写入）。
 * audio 是页面里真实播放的那个 <audio> 元素（hidden、留在 DOM 中）；验收可直接读它的
 * currentTime / paused / src / error / duration。
 */
export interface GreetingDebugStatus {
  /** 当前时段的键：morning / noon / evening；还没选定时为 null。 */
  readonly key: GreetingKey | null
  readonly title: string | null
  readonly transcript: string | null
  /** public 下的原声 WAV 路径（如 /audio/greetings/evening.wav）。 */
  readonly src: string | null
  readonly phase: GreetingPhase
  /** 本次问候触发的时刻（epoch ms）。 */
  readonly startedAt: number | null
  /** 原声自然结束的时刻（epoch ms）；未结束/失败为 null。 */
  readonly endedAt: number | null
  /** play() 被拒绝时的错误文本（如 NotAllowedError: ...）；没有则为 null。 */
  readonly playError: string | null
  /** audio error 事件对应的媒体错误文本；没有则为 null。 */
  readonly mediaError: string | null
  /** 没有触发问候时的原因（如 already-greeted-this-window）。 */
  readonly skipped: string | null
  /** 真实播放的 <audio> 元素；尚未挂载时为 null。 */
  readonly audio: HTMLAudioElement | null
}

export const GREETINGS: Readonly<Record<GreetingKey, Greeting>> = Object.freeze({
  morning: Object.freeze({
    key: 'morning',
    title: tk('早上好'),
    transcript: '早安。我刚刚读到一段有趣的兵法，要一起研究一下吗？', // i18n-ok: original Chinese game voice transcript; the subtitle must match the recorded audio
    src: '/audio/greetings/morning.wav',
    hours: '05:00–11:29',
  }),
  noon: Object.freeze({
    key: 'noon',
    title: tk('中午好'),
    transcript: '下午的作战方案要进行一些修正，这样可以保证更高的效率。', // i18n-ok: original Chinese game voice transcript; the subtitle must match the recorded audio
    src: '/audio/greetings/noon.wav',
    hours: '11:30–17:59',
  }),
  evening: Object.freeze({
    key: 'evening',
    title: tk('晚上好'),
    transcript: '嗯？这么快就到晚上了？跟你在一起，时间总是会过得格外快。', // i18n-ok: original Chinese game voice transcript; the subtitle must match the recorded audio
    src: '/audio/greetings/evening.wav',
    hours: '18:00–04:59',
  }),
})

/** 上午问候从本地 05:00 开始（含）。 */
export const GREETING_MORNING_START_MINUTE = 5 * 60 // 300
/** 上午 → 中午 的分界：11:30。 */
export const GREETING_NOON_START_MINUTE = 11 * 60 + 30 // 690
/** 中午 → 晚上 的分界：18:00。 */
export const GREETING_EVENING_START_MINUTE = 18 * 60 // 1080
/** 一天 1440 分钟，00:00 即 0。 */
export const GREETING_MINUTES_PER_DAY = 24 * 60

/** 一个窗口只问候一次：sessionStorage 键（reload 保留 → 不重播；新窗口/新进程的 sessionStorage 为空 → 重新问候）。 */
export const GREETING_STORAGE_KEY = 'kokomi.welcomeGreeting.v1'

/** 原声播放音量（0.85–1 之间；不循环）。 */
export const GREETING_VOLUME = 0.9

/** 音频自然结束后，字幕继续停留的时间（然后开始淡出）。 */
export const GREETING_HOLD_AFTER_END_MS = 1400
/** 字幕淡出时长。与上面的停留相加 = 音频结束后约 2.0s 才完全退场。 */
export const GREETING_FADE_MS = 600
/** 音频结束后的字幕尾部总时长（停留 + 淡出）。 */
export const GREETING_TAIL_AFTER_END_MS = GREETING_HOLD_AFTER_END_MS + GREETING_FADE_MS
/** play() 被拒绝 / 音频出错时，字幕仍然温和展示的时长（之后按同样的 hold + fade 退场）；不阻塞 UI。 */
export const GREETING_FALLBACK_DISPLAY_MS = 3200

/** 把 0–1439 之外的分钟数规整进一天；非有限数直接拒绝（调用方传了坏值）。 */
function normalizeMinuteOfDay(minuteOfDay: number): number {
  if (typeof minuteOfDay !== 'number' || !Number.isFinite(minuteOfDay)) {
    throw new RangeError('greetingForMinuteOfDay: minute must be a finite number')
  }
  const m = Math.floor(minuteOfDay)
  return ((m % GREETING_MINUTES_PER_DAY) + GREETING_MINUTES_PER_DAY) % GREETING_MINUTES_PER_DAY
}

/**
 * 按本机当天已过的分钟数（0 = 00:00，1439 = 23:59）选问候。
 * 边界：
 *   00:00–04:59 evening · 05:00–11:29 morning · 11:30–17:59 noon · 18:00–23:59 evening
 */
export function greetingForMinuteOfDay(minuteOfDay: number): Greeting {
  const m = normalizeMinuteOfDay(minuteOfDay)
  if (m >= GREETING_MORNING_START_MINUTE && m < GREETING_NOON_START_MINUTE) return GREETINGS.morning
  if (m >= GREETING_NOON_START_MINUTE && m < GREETING_EVENING_START_MINUTE) return GREETINGS.noon
  return GREETINGS.evening
}

/** 本地时间的分钟数：getHours()/getMinutes() 都是本地时区（不看 UTC）。 */
export function minuteOfDayForTime(time: Date = new Date()): number {
  if (!(time instanceof Date) || Number.isNaN(time.getTime())) throw new RangeError('minuteOfDayForTime: invalid Date')
  return time.getHours() * 60 + time.getMinutes()
}

/** 按本地时间（Date）选问候；秒与毫秒不参与判断。 */
export function greetingForTime(time: Date = new Date()): Greeting {
  return greetingForMinuteOfDay(minuteOfDayForTime(time))
}

/** 读取「本窗口是否已经问候过」。sessionStorage 不可用时返回 null（当作没问候过，由模块级标记兜底）。 */
export function readGreetingMark(): string | null {
  try {
    const v = window.sessionStorage.getItem(GREETING_STORAGE_KEY)
    return v && v.length ? v : null
  } catch {
    return null
  }
}

/** 写入「本窗口已问候」标记（写入失败不抛错：同一页面生命周期内仍由模块级标记挡住重复）。 */
export function writeGreetingMark(key: GreetingKey): boolean {
  try {
    window.sessionStorage.setItem(GREETING_STORAGE_KEY, JSON.stringify({ key, at: Date.now() }))
    return true
  } catch {
    return false
  }
}
