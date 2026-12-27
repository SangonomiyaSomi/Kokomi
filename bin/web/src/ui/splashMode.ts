/**
 * 第五轮 · 启动画面的运行模式（React 星轨 / 桌面壳已播过星轨的交接）与只读验收探针 window.__kokomiSplash。
 *
 * 背景：桌面壳（Electron）在显示主页面之前已经用 desktop/src/loading.html 完整播放过一遍 10.7s 星轨
 * （同一路径、同一时序，由 k5-shell 实现）。主进程在切入主页面时把 URL 的 hash 设为 #kokomi-shell；
 * React 读到这个显式信号（或发现自己就在桌面壳里）就不再重播一次星轨，boot 完成即直接挂载主界面与问候。
 * 浏览器直连 / 无壳环境没有这个信号 → React 星轨完整实际运行约 10.7s 后进主界面。
 *
 * 契约（与 k5-shell 对齐，根端确认）：
 *   - 跳过信号：location.hash === '#kokomi-shell'（精确值，不用 query，避免污染 serverUrl）。
 *   - 第三轮修订：不再以「运行在桌面壳里」(window.openfishShell / data-shell=desktop) 作为跳过信号。
 *     桌面壳普通启动不再播放旧自绘 loading.html，也不再带 #kokomi-shell；普通启动、安装后首次启动与
 *     Onboarding finishing 全部由同一个 React <ConstellationSplash /> 播放约 10.7s 星轨。
 *     只有显式 hash/query 交接信号（旧构建或人工验收）才跳过 React 星轨。
 *   - 兼容：?shellSplash=done 或 ?shellSplash=1（早期约定的 query，不主动使用）。
 */

import {
  SPLASH_BEAM_MS, SPLASH_CENTER_IGNITE_MS, SPLASH_LEAD_IN_MS, SPLASH_SEGMENT_ARRIVE_MS, SPLASH_SEGMENT_START_MS,
  SPLASH_SETTLE_MS, SPLASH_SETTLE_START_MS, SPLASH_STAR_ON_MS, SPLASH_TIMING, SPLASH_TOTAL_MS, SPLASH_UNMOUNT_GRACE_MS,
} from './constellationTimeline.ts'

/** 桌面壳交接信号：主页面 URL 的 hash。 */
export const SHELL_HANDOFF_HASH = '#kokomi-shell'
/** 早期约定的 query 跳过信号（仅为兼容保留）。 */
export const SHELL_HANDOFF_QUERY_KEY = 'shellSplash'

export interface SplashEnvironment {
  readonly hash: string
  readonly search: string
  readonly hasShellBridge: boolean
  readonly datasetShell?: string | undefined
}

/** 纯函数：当前 URL/桥接环境是否表示「桌面壳已经播过星轨」。便于 Node 单测。 */
export function isShellSplashHandoff(env: SplashEnvironment): boolean {
  const rawHash = String(env.hash || '')
  const hash = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash
  if (hash === 'kokomi-shell') return true
  try {
    const q = new URLSearchParams(String(env.search || ''))
    const v = q.get(SHELL_HANDOFF_QUERY_KEY)
    if (v === 'done' || v === '1') return true
  } catch { /* malformed query: ignore */ }
  // hasShellBridge / datasetShell 仍保留在环境结构里供旧探针调用，但不再作为跳过 React 星轨的依据。
  return false
}

/** 读取当前页面环境并判定是否桌面壳交接模式；任何异常都退回「不跳过」（与普通浏览器一致）。 */
export function detectShellSplashHandoff(): boolean {
  try {
    if (typeof window === 'undefined' || typeof location === 'undefined') return false
    return isShellSplashHandoff({
      hash: location.hash,
      search: location.search,
      hasShellBridge: 'openfishShell' in window,
      datasetShell: document.documentElement?.dataset?.shell,
    })
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// 只读验收探针 window.__kokomiSplash（getter：每次读取返回最新快照，对象冻结）
// ---------------------------------------------------------------------------

export type SplashMode = 'react' | 'shell-handoff'
export type SplashProbePhase = 'animating' | 'settled' | 'skipped'

export interface KokomiSplashStatus {
  /** react = 浏览器/无壳直连，React 星轨完整实跑；shell-handoff = 桌面壳已播过，React 不再挂载星轨。 */
  readonly mode: SplashMode
  readonly phase: SplashProbePhase
  /** 启动画面动画总时长（ms）：10700。 */
  readonly totalMs: number
  /** React 实际等待进入主界面的时长（ms）：10700 + 约 60ms 的末帧余量。壳交接模式为 0。 */
  readonly lifetimeMs: number
  /** React 星轨开始时刻（epoch ms）；壳交接模式为 null。 */
  readonly startedAt: number | null
  /** React 星轨结束（主界面挂载）时刻（epoch ms）；尚未结束时为 null。 */
  readonly finishedAt: number | null
  /** 已运行的毫秒数（封顶 lifetimeMs；壳交接模式为 0）。 */
  readonly elapsedMs: number
  readonly timing: typeof SPLASH_TIMING
}

interface ProbeRuntime {
  booted: boolean
  mode: SplashMode
  phase: SplashProbePhase
  startedAt: number | null
  finishedAt: number | null
}

const runtime: ProbeRuntime = { booted: false, mode: 'react', phase: 'animating', startedAt: null, finishedAt: null }

function snapshot(): KokomiSplashStatus {
  const lifetimeMs = runtime.mode === 'shell-handoff' ? 0 : SPLASH_TOTAL_MS + SPLASH_UNMOUNT_GRACE_MS
  const elapsedMs = runtime.startedAt === null
    ? 0
    : runtime.finishedAt !== null
      ? lifetimeMs
      : Math.min(lifetimeMs, Math.max(0, Date.now() - runtime.startedAt))
  return Object.freeze({
    mode: runtime.mode,
    phase: runtime.phase,
    totalMs: SPLASH_TOTAL_MS,
    lifetimeMs,
    startedAt: runtime.startedAt,
    finishedAt: runtime.finishedAt,
    elapsedMs,
    timing: SPLASH_TIMING,
  })
}

function installProbe(): void {
  try {
    if (typeof window === 'undefined') return
    Object.defineProperty(window, '__kokomiSplash', {
      configurable: true,
      enumerable: false,
      get: () => snapshot(),
    })
  } catch { /* a locked-down page simply has no probe */ }
}

/**
 * App 首次渲染时调用一次（幂等）：判定模式、记录开始时刻、安装只读探针。
 * 返回 true 表示「桌面壳已播过星轨」——React 不应挂载/播放星轨，也不等 10.7s。
 */
export function bootSplashProbe(): boolean {
  if (!runtime.booted) {
    runtime.booted = true
    if (detectShellSplashHandoff()) {
      runtime.mode = 'shell-handoff'
      runtime.phase = 'skipped'
      runtime.startedAt = null
      runtime.finishedAt = null
    } else {
      runtime.mode = 'react'
      runtime.phase = 'animating'
      runtime.startedAt = Date.now()
      runtime.finishedAt = null
    }
    installProbe()
  }
  return runtime.mode === 'shell-handoff'
}

/** React 星轨播完、主界面即将挂载时调用；记录 finishedAt 并结束 animating。 */
export function settleSplashProbe(): void {
  if (runtime.mode === 'react' && runtime.phase === 'animating') {
    runtime.finishedAt = Date.now()
    runtime.phase = 'settled'
  }
}

declare global {
  interface Window {
    /** 只读验收探针（第五轮）：当前启动画面模式、时序与运行状态。 */
    __kokomiSplash?: Readonly<KokomiSplashStatus>
  }
}

// 重新导出供根端/测试从本模块也能读到全部时间线常量（单一来源仍是 constellationTimeline.ts）。
export {
  SPLASH_BEAM_MS, SPLASH_CENTER_IGNITE_MS, SPLASH_LEAD_IN_MS, SPLASH_SEGMENT_ARRIVE_MS, SPLASH_SEGMENT_START_MS,
  SPLASH_SETTLE_MS, SPLASH_SETTLE_START_MS, SPLASH_STAR_ON_MS, SPLASH_TOTAL_MS, SPLASH_UNMOUNT_GRACE_MS,
}
