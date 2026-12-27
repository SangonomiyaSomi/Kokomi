// 第五轮 · 分时问候纯函数单测。可直接用 Node 运行（Node ≥23 默认剥离 TS 类型）：
//   cd bin/web && node --test src/ui/welcomeGreeting.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  GREETINGS, GREETING_FADE_MS, GREETING_FALLBACK_DISPLAY_MS, GREETING_HOLD_AFTER_END_MS, GREETING_STORAGE_KEY,
  GREETING_TAIL_AFTER_END_MS, GREETING_VOLUME, greetingForMinuteOfDay, greetingForTime, minuteOfDayForTime,
  readGreetingMark, writeGreetingMark,
} from './welcomeGreeting.ts'

const at = (h: number, m: number, s = 0) => new Date(2026, 11, 26, h, m, s) // 本地时间，不涉及时区换算

test('本地时间边界：key / wav URL / 标题 / 原文一一对应', () => {
  const cases: Array<[number, 'morning' | 'noon' | 'evening', string, string, string]> = [
    // 分钟, 期望 key, 期望标题, 期望 wav, 期望原文
    [3 * 60, 'evening', '晚上好', '/audio/greetings/evening.wav', '嗯？这么快就到晚上了？跟你在一起，时间总是会过得格外快。'],
    [4 * 60 + 59, 'evening', '晚上好', '/audio/greetings/evening.wav', '嗯？这么快就到晚上了？跟你在一起，时间总是会过得格外快。'],
    [5 * 60, 'morning', '早上好', '/audio/greetings/morning.wav', '早安。我刚刚读到一段有趣的兵法，要一起研究一下吗？'],
    [11 * 60 + 29, 'morning', '早上好', '/audio/greetings/morning.wav', '早安。我刚刚读到一段有趣的兵法，要一起研究一下吗？'],
    [11 * 60 + 30, 'noon', '中午好', '/audio/greetings/noon.wav', '下午的作战方案要进行一些修正，这样可以保证更高的效率。'],
    [17 * 60 + 59, 'noon', '中午好', '/audio/greetings/noon.wav', '下午的作战方案要进行一些修正，这样可以保证更高的效率。'],
    [18 * 60, 'evening', '晚上好', '/audio/greetings/evening.wav', '嗯？这么快就到晚上了？跟你在一起，时间总是会过得格外快。'],
    [23 * 60 + 59, 'evening', '晚上好', '/audio/greetings/evening.wav', '嗯？这么快就到晚上了？跟你在一起，时间总是会过得格外快。'],
  ]
  for (const [minute, key, title, src, transcript] of cases) {
    const g = greetingForMinuteOfDay(minute)
    assert.equal(g.key, key, `minute ${minute} → key`)
    assert.equal(g.title, title, `minute ${minute} → title`)
    assert.equal(g.src, src, `minute ${minute} → src`)
    assert.equal(g.transcript, transcript, `minute ${minute} → transcript`)
    assert.equal(greetingForMinuteOfDay(minute), GREETINGS[key])
  }
})

test('greetingForTime 用本地 Date 的时/分，秒不影响；与分钟函数一致', () => {
  const expect: Array<[number, number, number, string]> = [
    [0, 0, 0, 'evening'], [3, 0, 0, 'evening'], [4, 59, 59, 'evening'],
    [5, 0, 0, 'morning'], [8, 30, 0, 'morning'], [11, 29, 59, 'morning'],
    [11, 30, 0, 'noon'], [15, 0, 0, 'noon'], [17, 59, 59, 'noon'],
    [18, 0, 0, 'evening'], [21, 15, 30, 'evening'], [23, 59, 59, 'evening'],
  ]
  for (const [h, m, s, key] of expect) {
    const d = at(h, m, s)
    assert.equal(minuteOfDayForTime(d), h * 60 + m)
    assert.equal(greetingForTime(d).key, key, `${h}:${m}:${s} → ${key}`)
  }
  assert.equal(greetingForTime(at(23, 59, 59)).key, 'evening')
  assert.equal(greetingForTime(at(11, 29, 59)).key, 'morning')
  assert.equal(greetingForTime().key, greetingForMinuteOfDay(new Date().getHours() * 60 + new Date().getMinutes()).key)
  assert.equal(greetingForTime(at(12, 0)).title, '中午好')
  // 中午的原声原文不是字面的“中午好”，而是游戏午间问候的原句；标题保持「中午好」。
  assert.equal(greetingForTime(at(12, 0)).transcript, '下午的作战方案要进行一些修正，这样可以保证更高的效率。')
  assert.notEqual(greetingForTime(at(12, 0)).title, greetingForTime(at(12, 0)).transcript)
})

test('一天 24 小时逐分钟连续覆盖 1440 分钟，没有空档', () => {
  for (let m = 0; m < 1440; m++) {
    const g = greetingForMinuteOfDay(m)
    assert.ok(['morning', 'noon', 'evening'].includes(g.key), `minute ${m}`)
    if (m < 300) assert.equal(g.key, 'evening')
    else if (m < 690) assert.equal(g.key, 'morning')
    else if (m < 1080) assert.equal(g.key, 'noon')
    else assert.equal(g.key, 'evening')
  }
  assert.equal(greetingForMinuteOfDay(300).key, 'morning')
  assert.equal(greetingForMinuteOfDay(299).key, 'evening')
  assert.equal(greetingForMinuteOfDay(689).key, 'morning')
  assert.equal(greetingForMinuteOfDay(690).key, 'noon')
  assert.equal(greetingForMinuteOfDay(1079).key, 'noon')
  assert.equal(greetingForMinuteOfDay(1080).key, 'evening')
})

test('越界分钟按一天取模；非有限数抛 RangeError', () => {
  assert.equal(greetingForMinuteOfDay(-1).key, 'evening') // 23:59
  assert.equal(greetingForMinuteOfDay(-240).key, 'evening') // 20:00
  assert.equal(greetingForMinuteOfDay(1440).key, 'evening') // 次日 00:00
  assert.equal(greetingForMinuteOfDay(1440 + 300).key, 'morning')
  assert.equal(greetingForMinuteOfDay(1440 + 690).key, 'noon')
  assert.equal(greetingForMinuteOfDay(1440 + 1080).key, 'evening')
  assert.equal(greetingForMinuteOfDay(300.9).key, 'morning') // 分钟小数向下取整
  for (const bad of [NaN, Infinity, -Infinity]) assert.throws(() => greetingForMinuteOfDay(bad), RangeError)
  assert.throws(() => minuteOfDayForTime(new Date('not a date')), RangeError)
})

test('三段原声的路径、标题、原文与关键常量', () => {
  assert.deepEqual(Object.keys(GREETINGS).sort(), ['evening', 'morning', 'noon'])
  assert.equal(GREETINGS.morning.src, '/audio/greetings/morning.wav')
  assert.equal(GREETINGS.noon.src, '/audio/greetings/noon.wav')
  assert.equal(GREETINGS.evening.src, '/audio/greetings/evening.wav')
  for (const g of Object.values(GREETINGS)) {
    assert.equal(g.src, `/audio/greetings/${g.key}.wav`)
    assert.ok(g.transcript.length > 10 && !g.transcript.includes('中午好')) // 原文里没有硬写的“中午好”
  }
  assert.equal(GREETING_STORAGE_KEY, 'kokomi.welcomeGreeting.v1')
  assert.ok(GREETING_VOLUME >= 0.85 && GREETING_VOLUME <= 1)
  assert.equal(GREETING_TAIL_AFTER_END_MS, 2000)
  assert.equal(GREETING_HOLD_AFTER_END_MS + GREETING_FADE_MS, GREETING_TAIL_AFTER_END_MS)
  assert.ok(GREETING_FALLBACK_DISPLAY_MS > 0)
})

test('「本窗口已问候」标记：sessionStorage 可读写；不可用时安全降级', () => {
  const mem = new Map<string, string>()
  const prev = (globalThis as { window?: unknown }).window
  try {
    ;(globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: (k: string) => (mem.has(k) ? mem.get(k) as string : null),
        setItem: (k: string, v: string) => { mem.set(k, v) },
      },
    }
    assert.equal(readGreetingMark(), null)
    assert.equal(writeGreetingMark('noon'), true)
    assert.ok(mem.has('kokomi.welcomeGreeting.v1'))
    const marked = readGreetingMark()
    assert.ok(marked && marked.includes('"noon"'))
    // 不可用（隐私模式 / 配额）时不抛错：read → null，write → false
    ;(globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: () => { throw new Error('SecurityError') },
        setItem: () => { throw new Error('QuotaExceededError') },
      },
    }
    assert.equal(readGreetingMark(), null)
    assert.equal(writeGreetingMark('evening'), false)
  } finally {
    if (prev === undefined) delete (globalThis as { window?: unknown }).window
    else (globalThis as { window?: unknown }).window = prev
  }
})
