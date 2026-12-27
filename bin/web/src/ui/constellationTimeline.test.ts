// 第八轮 · 星轨启动画面时间线 / 坐标 / 壳交接判定单测（纯函数，无浏览器）：
//   r8-waterthread-6：命座每 1900ms 点亮，第 6 个 9500ms 开始点亮，每颗 500ms 完全点亮（至 10000ms），收束 700ms，总时长 10700ms。
//   cd bin/web && node --test src/ui/constellationTimeline.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SPLASH_BEAMS, SPLASH_BEAM_COUNT, SPLASH_BEAM_MS, SPLASH_CENTER_IGNITE_MS, SPLASH_DARK_RAILS, SPLASH_LEAD_IN_MS,
  SPLASH_FIRST_BEAM_MS, SPLASH_LAST_LIT_START_MS, SPLASH_LIT_BEAT_MS, SPLASH_RAYS_LIGHT_MS,
  SPLASH_SEGMENT_ARRIVE_MS, SPLASH_SEGMENT_START_MS, SPLASH_SETTLE_MS, SPLASH_SETTLE_START_MS, SPLASH_SOURCE_SIZE,
  SPLASH_STARS, SPLASH_STAR_IGNITE_MS, SPLASH_STAR_ON_MS, SPLASH_STAR_ORDER, SPLASH_STARS_SEQUENCE, SPLASH_TIMING,
  SPLASH_TOTAL_MS, SPLASH_TOTAL_SECONDS, SPLASH_UNMOUNT_GRACE_MS, SPLASH_VIEWBOX, SPLASH_VIEWBOX_ATTR, SPLASH_WATERMARK_URL,
  splashStateAt,
} from './constellationTimeline.ts'
import { bootSplashProbe, isShellSplashHandoff, settleSplashProbe, SHELL_HANDOFF_HASH } from './splashMode.ts'

test('时间线常量：命座间隔 1900ms、第 6 个 9500ms 开始点亮、每颗 500ms 完全点亮、总时长 10.7s 不变', () => {
  assert.equal(SPLASH_CENTER_IGNITE_MS, 400)
  assert.equal(SPLASH_LEAD_IN_MS, 400)
  assert.equal(SPLASH_LIT_BEAT_MS, 1900)
  assert.equal(SPLASH_FIRST_BEAM_MS, 1500)
  assert.equal(SPLASH_BEAM_MS, 1900)
  assert.equal(SPLASH_BEAM_COUNT, 5)
  assert.equal(SPLASH_STAR_IGNITE_MS, 300)
  assert.equal(SPLASH_RAYS_LIGHT_MS, 500)
  assert.equal(SPLASH_LAST_LIT_START_MS, 9500)
  assert.equal(SPLASH_SETTLE_START_MS, 10000)
  assert.equal(SPLASH_SETTLE_MS, 700)
  assert.equal(SPLASH_TOTAL_MS, 10700)
  assert.equal(SPLASH_TOTAL_SECONDS, 10.7)
  assert.equal(SPLASH_LAST_LIT_START_MS, 5 * SPLASH_LIT_BEAT_MS)
  assert.equal(SPLASH_SETTLE_START_MS, SPLASH_LAST_LIT_START_MS + SPLASH_RAYS_LIGHT_MS)
  assert.equal(SPLASH_TOTAL_MS, SPLASH_SETTLE_START_MS + SPLASH_SETTLE_MS)
  assert.equal(SPLASH_FIRST_BEAM_MS, SPLASH_LIT_BEAT_MS - SPLASH_LEAD_IN_MS)
  assert.equal(SPLASH_TIMING.totalMs, 10700)
  assert.equal(SPLASH_TIMING.beamMs, 1900)
  assert.equal(SPLASH_TIMING.litBeatMs, 1900)
  assert.equal(SPLASH_TIMING.firstBeamMs, 1500)
  assert.equal(SPLASH_TIMING.leadInMs, 400)
  assert.equal(SPLASH_TIMING.raysLightMs, 500)
  assert.equal(SPLASH_TIMING.lastLitStartMs, 9500)
  assert.equal(SPLASH_TIMING.settleMs, 700)
  assert.equal(SPLASH_TIMING.settleStartMs, 10000)
  assert.ok(SPLASH_UNMOUNT_GRACE_MS >= 0 && SPLASH_UNMOUNT_GRACE_MS < 120)
})

test('点亮顺序：中心 → 内左 → 顶部 → 右中 → 底部 → 最左；点亮时刻 0 / 1900 / 3800 / 5700 / 7600 / 9500', () => {
  assert.deepEqual([...SPLASH_STAR_ORDER], ['center', 'innerLeft', 'top', 'right', 'bottom', 'left'])
  assert.deepEqual([...SPLASH_SEGMENT_START_MS], [400, 1900, 3800, 5700, 7600])
  assert.deepEqual([...SPLASH_SEGMENT_ARRIVE_MS], [1900, 3800, 5700, 7600, 9500])
  assert.deepEqual([...SPLASH_STAR_ON_MS], [0, 1900, 3800, 5700, 7600, 9500])
  assert.deepEqual(SPLASH_STARS_SEQUENCE.map((s) => s.id), [...SPLASH_STAR_ORDER])
  assert.deepEqual(SPLASH_STARS_SEQUENCE.map((s) => s.onMs), [...SPLASH_STAR_ON_MS])
  assert.equal(SPLASH_STARS_SEQUENCE[0].igniteMs, 400) // 中心星 0.4s 开场
  for (const s of SPLASH_STARS_SEQUENCE.slice(1)) assert.equal(s.igniteMs, 300)
  for (let i = 1; i < SPLASH_STAR_ON_MS.length; i++) assert.equal(SPLASH_STAR_ON_MS[i] - SPLASH_STAR_ON_MS[i - 1], 1900)
  // 第 6 个命之座（最左）在 9500ms 开始点亮；整颗 500ms 绽放后 10000ms 六颗完全点亮，再收束 700ms 到 10700ms
  assert.equal(SPLASH_STAR_ON_MS[5], 9500)
  assert.equal(SPLASH_STAR_ON_MS[5], SPLASH_LAST_LIT_START_MS)
  assert.equal(SPLASH_STAR_ON_MS[5] + SPLASH_RAYS_LIGHT_MS, SPLASH_SETTLE_START_MS)
  assert.equal(SPLASH_STAR_ON_MS[5] + SPLASH_RAYS_LIGHT_MS, 10000)
  assert.equal(SPLASH_SETTLE_START_MS + SPLASH_SETTLE_MS, SPLASH_TOTAL_MS)
})

test('五段光束：首段 400→1900（1500ms），其余每段 1900ms；抵达即开始点亮目标星并发射下一段；首尾相接沿图中的亮线', () => {
  assert.equal(SPLASH_BEAMS.length, 5)
  const edges = SPLASH_BEAMS.map((b) => b.from + '->' + b.to)
  assert.deepEqual(edges, ['center->innerLeft', 'innerLeft->top', 'top->right', 'right->bottom', 'bottom->left'])
  SPLASH_BEAMS.forEach((b, i) => {
    assert.equal(b.index, i)
    assert.equal(b.arriveMs - b.startMs, i === 0 ? 1500 : 1900, 'segment ' + i + ' lasts ' + (i === 0 ? 1500 : 1900) + 'ms')
    assert.equal(b.startMs, SPLASH_SEGMENT_START_MS[i])
    assert.equal(b.arriveMs, SPLASH_SEGMENT_ARRIVE_MS[i])
    if (i === 0) {
      // 中心星 0ms 开始渐亮（0.4s 后核心满亮），第一段光束从中心星射出，行进 1500ms 于 1900ms 抵达内左
      assert.equal(b.startMs, SPLASH_STAR_ON_MS[0] + SPLASH_CENTER_IGNITE_MS)
      assert.equal(b.startMs, 400)
      assert.equal(b.from, 'center')
    } else {
      // 抵达即开始点亮目标星并发射下一段：第 i 段从第 i 颗星（刚被上一段点亮）射出
      assert.equal(b.startMs, SPLASH_STAR_ON_MS[i], 'segment ' + i + ' leaves the star that was just lit')
    }
    assert.equal(b.arriveMs, SPLASH_STAR_ON_MS[i + 1], 'segment ' + i + ' arrives exactly when the next star lights')
    if (i > 0) {
      const prev = SPLASH_BEAMS[i - 1]
      assert.equal(prev.to, b.from)
      assert.equal(prev.x2, b.x1)
      assert.equal(prev.y2, b.y1)
    }
    const a = SPLASH_STARS[b.from]
    const c = SPLASH_STARS[b.to]
    assert.deepEqual([b.x1, b.y1, b.x2, b.y2], [a.x, a.y, c.x, c.y])
  })
})

test('六星坐标与原图一致；暗底线稿只有五条主丝，不再包含多余的「内左—最左」边', () => {
  assert.deepEqual({ ...SPLASH_STARS.center }, { id: 'center', x: 2037, y: 1103 })
  assert.deepEqual({ ...SPLASH_STARS.innerLeft }, { id: 'innerLeft', x: 1551, y: 929 })
  assert.deepEqual({ ...SPLASH_STARS.left }, { id: 'left', x: 1252, y: 1093 })
  assert.deepEqual({ ...SPLASH_STARS.top }, { id: 'top', x: 1914, y: 464 })
  assert.deepEqual({ ...SPLASH_STARS.right }, { id: 'right', x: 2422, y: 1133 })
  assert.deepEqual({ ...SPLASH_STARS.bottom }, { id: 'bottom', x: 1914, y: 1600 })
  assert.deepEqual(SPLASH_SOURCE_SIZE, { width: 3840, height: 2160 })
  assert.equal(SPLASH_DARK_RAILS.length, 5)
  assert.deepEqual(SPLASH_DARK_RAILS.map(r => r.id), SPLASH_BEAMS.map(b => `${b.from}-${b.to}`))
  assert.equal(SPLASH_DARK_RAILS.some(r => r.id === 'innerLeft-left'), false)
})

test('viewBox 是原图坐标系里的正方形：覆盖六星、水纹线稿边界与星芒余量；meet 等比不拉伸', () => {
  assert.equal(SPLASH_VIEWBOX.width, SPLASH_VIEWBOX.height)
  assert.equal(SPLASH_VIEWBOX_ATTR, '1048 202 1660 1660')
  for (const s of Object.values(SPLASH_STARS)) {
    assert.ok(s.x > SPLASH_VIEWBOX.x + 100 && s.x < SPLASH_VIEWBOX.x + SPLASH_VIEWBOX.width - 100, `${s.id} x inside viewBox with margin`)
    assert.ok(s.y > SPLASH_VIEWBOX.y + 100 && s.y < SPLASH_VIEWBOX.y + SPLASH_VIEWBOX.height - 100, `${s.id} y inside viewBox with margin`)
  }
  // motif-lg.png 的 alpha 边界实测为 (1216,393)–(2684,1735)：完全在舞台内
  assert.ok(SPLASH_VIEWBOX.x <= 1216 && 2684 <= SPLASH_VIEWBOX.x + SPLASH_VIEWBOX.width)
  assert.ok(SPLASH_VIEWBOX.y <= 393 && 1735 <= SPLASH_VIEWBOX.y + SPLASH_VIEWBOX.height)
  assert.equal(SPLASH_WATERMARK_URL, '/art/constellation/motif-lg.png')
  assert.ok(!/0[1-6]-(color|mono)|c0[1-6]/.test(SPLASH_WATERMARK_URL))
})

test('splashStateAt：点亮时刻/飞行光束/收束与结束状态（新时序）', () => {
  const at = (ms: number) => splashStateAt(ms)
  assert.deepEqual(at(-50), { ...at(0) }) // 负值夹到 0
  assert.equal(at(0).litStars, 1)
  assert.deepEqual([...at(0).litStarIds], ['center'])
  assert.equal(at(0).activeBeam, null)
  assert.equal(at(0).finished, false)
  assert.equal(at(399).litStars, 1)
  assert.equal(at(399).activeBeam, null)
  assert.equal(at(400).activeBeam, 0) // 第 1 段从中心星出发
  assert.equal(at(400).beamProgress, 0)
  assert.equal(at(1150).beamProgress, 0.5) // 首段 1.5s 飞到一半
  assert.equal(at(1899).activeBeam, 0)
  assert.equal(at(1899).litStars, 1)
  assert.ok(at(1899).beamProgress > 0.999)
  assert.equal(at(1900).litStars, 2) // 抵达内左并开始点亮；第 2 段同时出发
  assert.deepEqual([...at(1900).litStarIds], ['center', 'innerLeft'])
  assert.equal(at(1900).activeBeam, 1)
  assert.equal(at(1900).beamProgress, 0)
  assert.equal(at(2850).beamProgress, 0.5) // 后续段 1.9s 飞到一半
  assert.equal(at(3799).litStars, 2)
  assert.equal(at(3800).litStars, 3)
  assert.equal(at(3800).activeBeam, 2)
  assert.equal(at(5700).litStars, 4)
  assert.equal(at(5700).activeBeam, 3)
  assert.equal(at(7600).litStars, 5)
  assert.equal(at(7600).activeBeam, 4)
  assert.equal(at(9499).litStars, 5)
  assert.equal(at(9499).activeBeam, 4)
  assert.ok(at(9499).beamProgress > 0.999)
  assert.equal(at(9500).litStars, 6) // 第 6 个命之座（最左）在 9500ms 开始点亮
  assert.equal(at(9500).activeBeam, null)
  assert.equal(at(9500).settling, false) // 9500–10000 仍在完成 0.5s 绽放，尚未进入收束
  assert.equal(at(9500).finished, false)
  assert.equal(at(9999).settling, false)
  assert.equal(at(10000).litStars, 6)
  assert.equal(at(10000).settling, true) // 9500 + 500ms 完全点亮，六颗全亮，开始收束
  assert.equal(at(10000).finished, false)
  assert.equal(at(10699).finished, false)
  assert.equal(at(10700).finished, true)
  assert.equal(at(10700).settling, true)
  assert.equal(at(999999).elapsedMs, SPLASH_TOTAL_MS)
  assert.equal(at(999999).finished, true)
  for (const t of [0, 400, 1150, 1900, 3800, 5700, 7600, 9500, 10000, 10600, 10700]) {
    const s = at(t)
    assert.equal(s.litStarIds.length, s.litStars)
    assert.equal(s.settling, t >= 10000)
  }
  assert.throws(() => splashStateAt(NaN), RangeError)
  assert.throws(() => splashStateAt(Infinity), RangeError)
})

test('壳交接信号：精确 hash #kokomi-shell 与兼容 query 才跳过 React 星轨；壳桥/桌面标记不再跳过（桌面壳内同一 React 星轨）', () => {
  assert.equal(SHELL_HANDOFF_HASH, '#kokomi-shell')
  const base = { hash: '', search: '', hasShellBridge: false, datasetShell: undefined }
  assert.equal(isShellSplashHandoff(base), false)
  assert.equal(isShellSplashHandoff({ ...base, hash: '#kokomi-shell' }), true)
  assert.equal(isShellSplashHandoff({ ...base, hash: 'kokomi-shell' }), true)
  assert.equal(isShellSplashHandoff({ ...base, hash: '#kokomi-shell-extra' }), false)
  assert.equal(isShellSplashHandoff({ ...base, hash: '#other' }), false)
  assert.equal(isShellSplashHandoff({ ...base, hasShellBridge: true }), false) // v4/v5: 壳桥不再作为跳过信号
  assert.equal(isShellSplashHandoff({ ...base, datasetShell: 'desktop' }), false) // v4/v5: 桌面壳内也由 React 播放同一星轨
  assert.equal(isShellSplashHandoff({ ...base, datasetShell: 'web' }), false)
  assert.equal(isShellSplashHandoff({ ...base, hash: '#kokomi-shell', search: '?x=1' }), true)
  assert.equal(isShellSplashHandoff({ ...base, search: '?shellSplash=done' }), true)
  assert.equal(isShellSplashHandoff({ ...base, search: '?shellSplash=1' }), true)
  assert.equal(isShellSplashHandoff({ ...base, search: '?shellSplash=0' }), false)
})

test('window.__kokomiSplash：React 模式从 animating → settled，记录开始/结束时刻；bootSplashProbe 幂等', () => {
  const g = globalThis as unknown as { window?: Record<string, unknown> }
  const prev = g.window
  try {
    g.window = {}
    assert.equal(bootSplashProbe(), false) // Node 里没有 location/document 的桌面信号 → React 星轨模式
    const s1 = (g.window as { __kokomiSplash?: Record<string, unknown> }).__kokomiSplash!
    assert.equal(s1.mode, 'react')
    assert.equal(s1.phase, 'animating')
    assert.equal(s1.totalMs, 10700)
    assert.equal(s1.lifetimeMs, 10700 + SPLASH_UNMOUNT_GRACE_MS)
    assert.equal(typeof s1.startedAt, 'number')
    assert.equal(s1.finishedAt, null)
    assert.deepEqual(s1.timing, SPLASH_TIMING)
    bootSplashProbe() // 再次调用（StrictMode 初始化 / 重渲染）不得重置开始时刻
    const s2 = (g.window as { __kokomiSplash?: Record<string, unknown> }).__kokomiSplash!
    assert.equal(s2.startedAt, s1.startedAt)
    assert.equal(s2.phase, 'animating')
    settleSplashProbe()
    const s3 = (g.window as { __kokomiSplash?: Record<string, unknown> }).__kokomiSplash!
    assert.equal(s3.phase, 'settled')
    assert.equal(typeof s3.finishedAt, 'number')
    assert.ok((s3.finishedAt as number) >= (s1.startedAt as number))
    assert.equal(s3.elapsedMs, s3.lifetimeMs)
    settleSplashProbe() // 幂等
    assert.equal((g.window as { __kokomiSplash?: { finishedAt: number } }).__kokomiSplash!.finishedAt, s3.finishedAt)
  } finally {
    if (prev === undefined) delete g.window
    else g.window = prev
  }
})

