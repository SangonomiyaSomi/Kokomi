/**
 * 第五轮 · 启动画面「心海命之座」的星图与时序（纯数据 + 纯函数；无 DOM / React / CSS 依赖）。
 *
 * 星点坐标来自参考原图 resources/pictures/命之座图标/命之座 完整.png（3840×2160）里六颗星的中心像素坐标，
 * 全部按原图坐标归一化进同一个 viewBox，所以任意窗口宽高下比例不变、不拉伸。
 * 点亮路径（五段都沿参考图里的亮青色连线）：
 *   中心 → 内左 → 顶部 → 右中 → 底部 → 最左
 * r8-waterthread-6（2026-12-27 修订）：命之座点亮间隔改为 1900 ms，第 6 个命之座（最左）在 9500 ms 开始点亮；
 *   每颗仍用 500 ms 从开始点亮到完全点亮（整颗星辉由非常小放大到最终大小并渐显），总时长仍为 10700 ms。
 *
 * 时间线（毫秒，从启动画面挂载起算）：
 *   0      中心星开始 0.5s 整星绽放（0→500 ms 完全点亮；核心 0→400 ms 渐亮）
 *   400    第 1 段光束：中心 → 内左   （出发 400 ms，行进 1500 ms）
 *   1900   第 1 段抵达内左并开始点亮；第 2 段：内左 → 顶部 出发（行进 1900 ms）
 *   3800   第 2 段抵达顶部并开始点亮；第 3 段：顶部 → 右中 出发（行进 1900 ms）
 *   5700   第 3 段抵达右中并开始点亮；第 4 段：右中 → 底部 出发（行进 1900 ms）
 *   7600   第 4 段抵达底部并开始点亮；第 5 段：底部 → 最左 出发（行进 1900 ms）
 *   9500   第 5 段抵达最左：第 6 个命之座（最左）开始点亮（六颗均已开始点亮，litStars=6）；整星 0.5s 绽放至 10000 ms
 *   10000  第 6 颗完全点亮：六颗全亮，开始收束（中心柔光绽开 + 一圈收束光环，700 ms）
 *   10700  启动画面结束 → 进入主界面（React 画面实际运行约 10.7s）
 * 命之座点亮时刻：中心 0 → 内左 1900 → 顶部 3800 → 右中 5700 → 底部 7600 → 最左 9500（统一间隔 1900 ms）。
 *
 * 本模块的导出全部被 ui/ConstellationSplash.tsx 原样重新导出，根端可以直接读取。
 */

export type SplashStarId = 'center' | 'innerLeft' | 'top' | 'right' | 'bottom' | 'left'

export interface SplashStarPoint {
  readonly id: SplashStarId
  /** 原图像素坐标（3840×2160 画布）。 */
  readonly x: number
  readonly y: number
}

export interface SplashStar extends SplashStarPoint {
  /** 点亮顺序：0 = 中心星（最先），5 = 最左（最后）。 */
  readonly order: number
  /** 这颗星开始点亮的时刻（ms，相对启动画面挂载）。中心星为 0；其余为光束抵达时刻。 */
  readonly onMs: number
  /** 目标星核心/ember 的渐显时长（ms）：中心星 400ms 渐亮；其余 300ms。整颗星辉的绽放另由 SPLASH_RAYS_LIGHT_MS=500ms 驱动（与 igniteMs 无关；中心星自 onMs=0 起同样 0.5s）。 */
  readonly igniteMs: number
}

export interface SplashBeam {
  readonly index: number
  readonly from: SplashStarId
  readonly to: SplashStarId
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
  /** 光束从 from 星射出的时刻（ms）。 */
  readonly startMs: number
  /** 光束头部抵达 to 星并开始点亮它的时刻（ms）；行进时长＝ arriveMs − startMs（首段 1500ms，其余 1900ms）。 */
  readonly arriveMs: number
}

export interface SplashRail {
  readonly id: string
  readonly from: SplashStarId
  readonly to: SplashStarId
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
}

/** 六颗星在原图（3840×2160）里的坐标：顶部、内左、最左、中心、右中、底部。 */
export const SPLASH_STARS: Readonly<Record<SplashStarId, SplashStarPoint>> = Object.freeze({
  center: Object.freeze({ id: 'center', x: 2037, y: 1103 }),
  innerLeft: Object.freeze({ id: 'innerLeft', x: 1551, y: 929 }),
  top: Object.freeze({ id: 'top', x: 1914, y: 464 }),
  right: Object.freeze({ id: 'right', x: 2422, y: 1133 }),
  bottom: Object.freeze({ id: 'bottom', x: 1914, y: 1600 }),
  left: Object.freeze({ id: 'left', x: 1252, y: 1093 }),
})

/** 点亮顺序：从最中心那颗星开始，依次沿亮线连到其余五颗；最后一颗是最左。 */
export const SPLASH_STAR_ORDER: readonly SplashStarId[] = Object.freeze(['center', 'innerLeft', 'top', 'right', 'bottom', 'left'])

/** 舞台 viewBox（原图坐标；正方形，覆盖六星 + 两侧星芒 + motif-lg 水纹线稿的范围）。 */
export const SPLASH_VIEWBOX = Object.freeze({ x: 1048, y: 202, width: 1660, height: 1660 })
/** 与 SPLASH_VIEWBOX 对应的 SVG viewBox 属性字符串。 */
export const SPLASH_VIEWBOX_ATTR = `${SPLASH_VIEWBOX.x} ${SPLASH_VIEWBOX.y} ${SPLASH_VIEWBOX.width} ${SPLASH_VIEWBOX.height}`
/** 素材原图尺寸（水纹线稿与星点共用同一套原图坐标）。 */
export const SPLASH_SOURCE_SIZE = Object.freeze({ width: 3840, height: 2160 })
/** 整体水纹底图（透明底矢量线稿，3840×2160，与星点坐标对齐；不是带游戏 UI 的截图，也不是六枚图标）。 */
export const SPLASH_WATERMARK_URL = '/art/constellation/motif-lg.png'

// ---------------------------------------------------------------------------
// 时间线常量（毫秒）。CSS 里的时长也由组件用这些常量写入的内联 CSS 变量驱动，只有一份来源。
// ---------------------------------------------------------------------------

/** 中心星开场：0 → 400ms 核心渐亮到满并射出第一束光；中心星星辉从 0ms 起 0.5s 整星绽放。 */
export const SPLASH_CENTER_IGNITE_MS = 400
/** 开场时长（别名，含义同 SPLASH_CENTER_IGNITE_MS）。 */
export const SPLASH_LEAD_IN_MS = SPLASH_CENTER_IGNITE_MS
/** r8-waterthread-6：命之座点亮间隔（毫秒）：中心 0 → 内左 1900 → 顶部 3800 → 右中 5700 → 底部 7600 → 最左 9500。 */
export const SPLASH_LIT_BEAT_MS = 1900
/** 第 1 段水光丝（中心→内左）行进时长：400ms 出发 → 1900ms 抵达（1500ms）。 */
export const SPLASH_FIRST_BEAM_MS = SPLASH_LIT_BEAT_MS - SPLASH_LEAD_IN_MS // 1500
/** 第 2–5 段水光丝行进时长（保留旧导出名；现等于命之座点亮间隔 1900ms，不再统一用于首段）。 */
export const SPLASH_BEAM_MS = SPLASH_LIT_BEAT_MS // 1900
/** 光束段数（六颗星连成一条路径 = 五段）。 */
export const SPLASH_BEAM_COUNT = 5
/** 目标星核心/ember 的渐显时长（保留旧导出名；整颗星的 0.5s 星辉绽放由 SPLASH_RAYS_LIGHT_MS 驱动）。 */
export const SPLASH_STAR_IGNITE_MS = 300
/** 每颗命之座（整颗星辉：核/内光/外晕/星芒）从开始点亮到完全点亮的时长：0.5s；核心仍 0.3s 内满亮。 */
export const SPLASH_RAYS_LIGHT_MS = 500
/** 整星绽放的起始缩放（相对最终大小 1；「非常小」）；星芒组另有 .06 起始缩放。 */
export const SPLASH_RAYS_SCALE_FROM = 0.06
/** 第 6 个命之座（最左）开始点亮的时刻：5 × 1900 = 9500ms。 */
export const SPLASH_LAST_LIT_START_MS = SPLASH_BEAM_COUNT * SPLASH_LIT_BEAT_MS // 9500
/** 六颗全部完全点亮、开始收束的时刻：9500 + 500 = 10000ms。 */
export const SPLASH_SETTLE_START_MS = SPLASH_LAST_LIT_START_MS + SPLASH_RAYS_LIGHT_MS // 10000
/** 全亮后的收束时长：700ms（10000 → 10700）。 */
export const SPLASH_SETTLE_MS = 700
/** 启动画面总时长：9500 + 500 + 700 = 10700ms（仍为 10.7s，六颗完整点亮后再收束进入主界面）。 */
export const SPLASH_TOTAL_MS = SPLASH_SETTLE_START_MS + SPLASH_SETTLE_MS // 10700
export const SPLASH_TOTAL_SECONDS = SPLASH_TOTAL_MS / 1000 // 10.7


/** 五段光束的发射时刻（ms）：400 / 1900 / 3800 / 5700 / 7600（首段 400ms 中心开场后出发；之后每颗开始点亮即发射下一段）。 */
export const SPLASH_SEGMENT_START_MS: readonly number[] = Object.freeze([SPLASH_LEAD_IN_MS, SPLASH_LIT_BEAT_MS, 2 * SPLASH_LIT_BEAT_MS, 3 * SPLASH_LIT_BEAT_MS, 4 * SPLASH_LIT_BEAT_MS])
/** 五段光束的抵达时刻（ms）：1900 / 3800 / 5700 / 7600 / 9500。也就是依次开始点亮的那五颗命之座的时刻（间隔 1900ms）。 */
export const SPLASH_SEGMENT_ARRIVE_MS: readonly number[] = Object.freeze(Array.from({ length: SPLASH_BEAM_COUNT }, (_, i) => (i + 1) * SPLASH_LIT_BEAT_MS))
/** 六颗星开始点亮时刻（ms，按 SPLASH_STAR_ORDER）：中心 0、内左 1900、顶部 3800、右中 5700、底部 7600、最左 9500。 */
export const SPLASH_STAR_ON_MS: readonly number[] = Object.freeze([0, ...SPLASH_SEGMENT_ARRIVE_MS])


/**
 * React 在 SPLASH_TOTAL_MS 之后再等一小段（约 60ms，约 3–4 帧）才卸载启动画面，
 * 保证 CSS 的 10.7s 收束动画完整播完最后一帧；动画本身的总时长仍是 SPLASH_TOTAL_MS。
 */
export const SPLASH_UNMOUNT_GRACE_MS = 60

/** 根端/验收可读的一站式时序表。 */
export const SPLASH_TIMING = Object.freeze({
  centerIgniteMs: SPLASH_CENTER_IGNITE_MS,
  leadInMs: SPLASH_LEAD_IN_MS,
  litBeatMs: SPLASH_LIT_BEAT_MS,
  beamMs: SPLASH_BEAM_MS,
  firstBeamMs: SPLASH_FIRST_BEAM_MS,
  beamCount: SPLASH_BEAM_COUNT,
  settleMs: SPLASH_SETTLE_MS,
  raysLightMs: SPLASH_RAYS_LIGHT_MS,
  raysScaleFrom: SPLASH_RAYS_SCALE_FROM,
  lastLitStartMs: SPLASH_LAST_LIT_START_MS,
  settleStartMs: SPLASH_SETTLE_START_MS,
  totalMs: SPLASH_TOTAL_MS,
  totalSeconds: SPLASH_TOTAL_SECONDS,
  segmentStartMs: SPLASH_SEGMENT_START_MS,
  arriveMs: SPLASH_SEGMENT_ARRIVE_MS,
  starOnMs: SPLASH_STAR_ON_MS,
})

/** 按点亮顺序排好的六颗星（含 onMs / igniteMs），供组件渲染与测试。 */
export const SPLASH_STARS_SEQUENCE: readonly SplashStar[] = Object.freeze(
  SPLASH_STAR_ORDER.map((id, order) => Object.freeze({
    ...SPLASH_STARS[id],
    order,
    onMs: SPLASH_STAR_ON_MS[order],
    igniteMs: order === 0 ? SPLASH_CENTER_IGNITE_MS : SPLASH_STAR_IGNITE_MS,
  })),
)

/** 五段光束（按发射顺序），每段沿参考图中的一条亮线。 */
export const SPLASH_BEAMS: readonly SplashBeam[] = Object.freeze(
  SPLASH_STAR_ORDER.slice(1).map((to, index) => {
    const from = SPLASH_STAR_ORDER[index]
    const a = SPLASH_STARS[from]
    const b = SPLASH_STARS[to]
    return Object.freeze({
      index,
      from,
      to,
      x1: a.x, y1: a.y,
      x2: b.x, y2: b.y,
      startMs: SPLASH_SEGMENT_START_MS[index],
      arriveMs: SPLASH_SEGMENT_ARRIVE_MS[index],
    })
  }),
)

/**
 * 参考图中可见的连线：只保留五条被水光丝点亮路径的暗底线稿（中心→内左→顶部→右中→底部→最左）。
 * 不再绘制「内左—最左」这条额外线段：最左的两颗命之座之间不应有任何连线。
 */
export const SPLASH_DARK_RAILS: readonly SplashRail[] = Object.freeze(
  SPLASH_BEAMS.map((b) => Object.freeze({ id: `${b.from}-${b.to}`, from: b.from, to: b.to, x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 })),
)

// ---------------------------------------------------------------------------
// 纯函数：给定从启动画面挂载起经过的毫秒数，说明此刻画面应该是什么状态（测试与根端验收可读）。
// ---------------------------------------------------------------------------

export interface SplashFrameState {
  /** 夹在 0..SPLASH_TOTAL_MS 的经过时间。 */
  readonly elapsedMs: number
  /** 已开始点亮（含正在渐亮/绽放）的星数：0ms 起为 1（中心），1900ms 起 2 … 9500ms 起 6。 */
  readonly litStars: number
  /** 已开始点亮的星（按点亮顺序）。 */
  readonly litStarIds: readonly SplashStarId[]
  /** 正在飞行的光束下标（0..4）；没有光束在途中时为 null。 */
  readonly activeBeam: number | null
  /** 正在飞行的光束的进度 0..1（linear）；没有光束时为 0。 */
  readonly beamProgress: number
  /** 是否已进入最后的收束阶段（>=10000ms，第 6 颗经过 0.5s 完全点亮后）。 */
  readonly settling: boolean
  /** 是否已到总时长（>=10700ms）：六颗全亮并完成收束，可以进入主界面。 */
  readonly finished: boolean
}

export function splashStateAt(elapsedMs: number): SplashFrameState {
  if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs)) throw new RangeError('splashStateAt: elapsedMs must be a finite number')
  const elapsed = Math.min(SPLASH_TOTAL_MS, Math.max(0, elapsedMs))
  let litStars = 0
  for (const on of SPLASH_STAR_ON_MS) if (elapsed >= on) litStars += 1
  let activeBeam: number | null = null
  let beamProgress = 0
  for (let i = 0; i < SPLASH_BEAMS.length; i++) {
    const b = SPLASH_BEAMS[i]
    if (elapsed >= b.startMs && elapsed < b.arriveMs) {
      activeBeam = i
      beamProgress = (elapsed - b.startMs) / (b.arriveMs - b.startMs)
      break
    }
  }
  return Object.freeze({
    elapsedMs: elapsed,
    litStars,
    litStarIds: Object.freeze(SPLASH_STAR_ORDER.slice(0, litStars)),
    activeBeam,
    beamProgress,
    settling: elapsed >= SPLASH_SETTLE_START_MS,
    finished: elapsed >= SPLASH_TOTAL_MS,
  })
}
