// 自动朗读逐字同步状态机单测：
//   - 新回复在 TTS 合成完成前隐藏，音频“真正开始播放”时才出现第一个字，并逐字显示到全文；
//   - 每条语音响应开头有 VOICE_PREROLL_MS 的静音缓冲（后端添加，防止音频设备冷启动吞掉第一个字），
//     缓冲期间气泡与第一个字都不能提前露出来，缓冲结束后才和真实声音一起开始逐字；
//   - 多条回复按顺序排队，后续气泡在轮到自己前保持隐藏，当前播放时预热下一条语音；
//   - 自动朗读关闭、TTS 不可用、历史消息：不隐藏、不朗读；
//   - 合成/播放失败、停止、关闭自动朗读：任何被隐藏或半途的气泡都立即显示全文；
//   - 手动朗读保持原样：不隐藏、不逐字。
// 运行：cd bin/web && node --test src/ui/voiceReveal.test.ts
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { AUDIO_PREROLL_MS } from '../../../src/core/audio-preroll.ts'

class FakeAudio {
  static instances: FakeAudio[] = []
  static playCalls: string[] = []
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  onplaying: (() => void) | null = null
  src = ''
  duration = NaN
  currentTime = 0
  pending: { resolve: () => void; reject: (e: unknown) => void } | null = null
  constructor() { FakeAudio.instances.push(this) }
  play(): Promise<void> {
    FakeAudio.playCalls.push(this.src)
    return new Promise<void>((resolve, reject) => { this.pending = { resolve, reject } })
  }
  pause(): void { /* 由用例显式模拟播放生命周期 */ }
  /** 模拟合成完成：play() 兑现，同时触发 playing 事件。 */
  start(durationSec: number): void {
    this.duration = durationSec
    const p = this.pending
    this.pending = null
    p?.resolve()
    this.onplaying?.()
  }
  end(): void { this.onended?.() }
  error(): void { this.onerror?.() }
}

const jsonResponse = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const fetchLog: string[] = []
const g = globalThis as unknown as Record<string, unknown>
const prev = { window: g.window, fetch: g.fetch, Audio: g.Audio, location: g.location }

g.window = new EventTarget()
g.location = { href: 'http://127.0.0.1:0/' }
g.Audio = FakeAudio
g.fetch = async (input: unknown) => {
  const url = typeof input === 'string' ? input : String(input)
  fetchLog.push(url)
  if (url.startsWith('/api/voice/settings')) {
    return jsonResponse({
      settings: { autoRead: true, cacheLimit: 100 },
      cache: { count: 0, bytes: 0, limit: 100 },
      tts: { enabled: true, available: true, model: 'kokomi-v5turbo', maxChars: 600 },
    })
  }
  if (url.startsWith('/api/voice/')) return new Response(new Uint8Array(48), { status: 200, headers: { 'content-type': 'audio/wav' } })
  return new Response('not found', { status: 404 })
}

const voice = await import('./voicePlayer.ts')
const msg = (id: string, role: 'pet' | 'user', text: string) => ({ id, role, text })
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
async function waitFor(cond: () => boolean, timeoutMs = 2500, intervalMs = 5): Promise<void> {
  const started = Date.now()
  while (!cond()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out')
    await sleep(intervalMs)
  }
}

after(() => {
  for (const k of ['window', 'fetch', 'Audio', 'location'] as const) {
    if (prev[k] === undefined) delete g[k]
    else g[k] = prev[k]
  }
})

await voice.loadVoiceConfig()
assert.equal(voice.getVoiceSnapshot().ready, true)
assert.equal(voice.getVoiceSnapshot().autoRead, true)
assert.equal(voice.getVoiceSnapshot().ttsAvailable, true)
assert.equal(voice.VOICE_PREROLL_MS, AUDIO_PREROLL_MS, '前端逐字等待必须与后端开头静音缓冲时长一致')

test('自动朗读：合成完成前隐藏，开头静音缓冲结束后与第一声一起逐字，结束显示全文', async () => {
  const petId = 'pet-reveal'
  voice.applyVoiceConfig(true, true)
  voice.voiceSyncMessages(petId, [], true)
  const text = '海风轻轻吹过。' // 7 个字素
  const seen: number[] = []
  const off = voice.subscribeVoice(() => {
    const n = Array.from(voice.voiceDisplayText('m1', text)).length
    if (seen[seen.length - 1] !== n) seen.push(n)
  })

  voice.voiceSyncMessages(petId, [msg('m1', 'pet', text)], true)
  // 合成尚未完成：气泡隐藏、不露出一字，界面由“准备语音”的三点指示占位。
  assert.equal(voice.isVoiceHidden('m1'), true)
  assert.equal(voice.voiceDisplayText('m1', text), '')
  assert.equal(voice.getVoiceSnapshot().preparing, 1)
  assert.equal(voice.getVoiceSnapshot().status, 'loading')
  assert.equal(voice.getVoiceSnapshot().currentId, 'm1')
  assert.equal(voice.getVoiceSnapshot().queued, 0)
  assert.deepEqual(seen, [0], '播放开始前没有任何字显示出来')
  // 自动朗读不再等待旧的 800ms settle：消息一到就发起了语音请求。
  assert.equal(FakeAudio.instances.length, 1)
  const audio = FakeAudio.instances[0]
  assert.equal(audio.src, '/api/voice/m1?pet=pet-reveal')
  assert.deepEqual(FakeAudio.playCalls, ['/api/voice/m1?pet=pet-reveal'])

  // TTS 完成，音频元素开始推进：响应开头有 VOICE_PREROLL_MS 静音缓冲，期间气泡仍不露出。
  audio.start(0.68) // 总时长 0.68s = 0.4s 开头静音缓冲 + 7 字 × 40ms
  assert.equal(voice.getVoiceSnapshot().status, 'playing')
  assert.equal(voice.isVoiceHidden('m1'), true, '开头静音缓冲期间气泡仍隐藏')
  assert.equal(voice.voiceDisplayText('m1', text), '')
  await sleep(Math.max(0, voice.VOICE_PREROLL_MS - 100))
  assert.equal(voice.voiceDisplayText('m1', text), '', '缓冲未结束时不能提前露出第一个字')
  // 缓冲播完，真实声音与第一个字同时开始；每字间隔按有效语音时长（总时长减缓冲）计算，约 40ms 一个字。
  await waitFor(() => voice.voiceDisplayText('m1', text) === '海', 1500)
  assert.equal(voice.isVoiceHidden('m1'), false)
  const firstAt = Date.now()
  await waitFor(() => voice.voiceDisplayText('m1', text) === text, 2000)
  const span = Date.now() - firstAt
  assert.ok(span >= 160 && span <= 520, `7 个字按有效 0.28s 应约 240ms 走完（不扣缓冲会是 ~580ms），实际 ${span}ms`)
  assert.deepEqual(seen, [0, 1, 2, 3, 4, 5, 6, 7], '每次只多露出一个字，顺序为原文前缀')
  assert.equal(voice.getVoiceSnapshot().preparing, 0)

  audio.end()
  assert.equal(voice.getVoiceSnapshot().status, 'idle')
  assert.equal(voice.getVoiceSnapshot().currentId, null)
  assert.equal(voice.getVoiceSnapshot().queued, 0)
  assert.equal(voice.voiceDisplayText('m1', text), text)
  off()
})

test('多条回复：后续气泡保持隐藏并排队；轮到它才播放/逐字；播放中预热下一条语音', async () => {
  const petId = 'pet-queue'
  voice.applyVoiceConfig(true, true)
  voice.voiceSyncMessages(petId, [], true)
  const first = '第一句。' // 4 字素
  const second = '第二句。'
  voice.voiceSyncMessages(petId, [msg('q0', 'user', '你好'), msg('q1', 'pet', first), msg('q2', 'pet', second)], true)

  assert.equal(voice.getVoiceSnapshot().currentId, 'q1')
  assert.equal(voice.getVoiceSnapshot().queued, 1)
  assert.equal(voice.getVoiceSnapshot().preparing, 2)
  assert.equal(voice.isVoiceHidden('q1'), true)
  assert.equal(voice.isVoiceHidden('q2'), true)
  assert.equal(fetchLog.filter(u => u.startsWith('/api/voice/q2')).length, 0, '第一条还在合成时不会抢跑预热')
  const audio = FakeAudio.instances[0]
  const playsBefore = FakeAudio.playCalls.length
  assert.deepEqual(FakeAudio.playCalls.slice(playsBefore - 1), ['/api/voice/q1?pet=pet-queue'])

  audio.start(0.56) // 总时长 0.56s = 0.4s 缓冲 + 4 字 × 40ms
  assert.equal(voice.getVoiceSnapshot().status, 'playing')
  assert.equal(voice.isVoiceHidden('q1'), true, '开头静音缓冲期间第一条也不露出')
  assert.equal(voice.isVoiceHidden('q2'), true, '第二条在轮到自己之前仍不显示')
  assert.equal(voice.voiceDisplayText('q2', second), '')
  assert.equal(voice.getVoiceSnapshot().queued, 1)
  await waitFor(() => !voice.isVoiceHidden('q1'), 1500)
  assert.equal(voice.getVoiceSnapshot().preparing, 1)
  await waitFor(() => fetchLog.some(u => u.startsWith('/api/voice/q2')))
  await waitFor(() => voice.voiceDisplayText('q1', first) === first, 1500)
  assert.equal(FakeAudio.playCalls.length, playsBefore, '预热不等于播放：第二条还没开始播')
  assert.equal(voice.isVoiceHidden('q2'), true)

  audio.end()
  // 间隔 VOICE_QUEUE_GAP_MS 后才轮到第二条，此时才请求并等待它自己的合成。
  await waitFor(() => FakeAudio.playCalls.length === playsBefore + 1)
  assert.equal(FakeAudio.playCalls[playsBefore], '/api/voice/q2?pet=pet-queue')
  assert.equal(voice.getVoiceSnapshot().currentId, 'q2')
  assert.equal(voice.getVoiceSnapshot().status, 'loading')
  assert.equal(voice.isVoiceHidden('q2'), true)
  assert.equal(voice.voiceDisplayText('q2', second), '')

  audio.start(0.56) // 同样 0.4s 开头静音缓冲 + 4 字
  assert.equal(voice.isVoiceHidden('q2'), true, '第二条自己开头缓冲期间仍不露出')
  await waitFor(() => !voice.isVoiceHidden('q2'), 1500)
  await waitFor(() => voice.voiceDisplayText('q2', second) === second, 1500)
  audio.end()
  assert.equal(voice.getVoiceSnapshot().status, 'idle')
  assert.equal(voice.getVoiceSnapshot().currentId, null)
  assert.equal(voice.getVoiceSnapshot().queued, 0)
  assert.equal(voice.getVoiceSnapshot().preparing, 0)
})

test('自动朗读关闭、TTS 不可用或历史记录：不隐藏、不朗读', async () => {
  const text = '这条直接出现。'
  const playsBefore = FakeAudio.playCalls.length
  voice.applyVoiceConfig(false, true)
  voice.voiceSyncMessages('pet-off', [], true)
  voice.voiceSyncMessages('pet-off', [msg('off1', 'user', '在吗'), msg('off2', 'pet', text)], true)
  assert.equal(voice.isVoiceHidden('off2'), false)
  assert.equal(voice.voiceDisplayText('off2', text), text)
  assert.equal(voice.getVoiceSnapshot().preparing, 0)
  assert.equal(FakeAudio.playCalls.length, playsBefore)

  voice.applyVoiceConfig(true, false)
  voice.voiceSyncMessages('pet-off2', [], true)
  voice.voiceSyncMessages('pet-off2', [msg('off3', 'pet', text)], true)
  assert.equal(voice.isVoiceHidden('off3'), false)
  assert.equal(voice.voiceDisplayText('off3', text), text)
  assert.equal(FakeAudio.playCalls.length, playsBefore)

  voice.applyVoiceConfig(true, true)
  voice.voiceSyncMessages('pet-off3', [msg('h1', 'user', '之前'), msg('h2', 'pet', text)], true)
  assert.equal(voice.isVoiceHidden('h2'), false)
  assert.equal(voice.voiceDisplayText('h2', text), text)
  assert.equal(FakeAudio.playCalls.length, playsBefore)
})

test('语音合成或播放失败：不把回复藏住，立即显示全文', async () => {
  voice.applyVoiceConfig(true, true)
  voice.voiceSyncMessages('pet-fail', [], true)
  const text = '就算语音坏了也要看得到。'
  voice.voiceSyncMessages('pet-fail', [msg('f1', 'pet', text)], true)
  assert.equal(voice.isVoiceHidden('f1'), true)
  const audio = FakeAudio.instances[0]
  assert.equal(voice.getVoiceSnapshot().status, 'loading')

  audio.error()
  assert.equal(voice.isVoiceHidden('f1'), false)
  assert.equal(voice.voiceDisplayText('f1', text), text)
  assert.equal(voice.getVoiceSnapshot().status, 'error')
  assert.equal(voice.getVoiceSnapshot().currentId, 'f1')
  assert.equal(voice.getVoiceSnapshot().preparing, 0)
  assert.equal(voice.getVoiceSnapshot().queued, 0)
})

test('关闭自动朗读或手动停止：半途的逐字立即显示全文；合成中关闭则取消等待', async () => {
  voice.applyVoiceConfig(true, true)
  voice.voiceSyncMessages('pet-stop', [], true)
  const text = '海风轻轻吹过。'
  voice.voiceSyncMessages('pet-stop', [msg('s1', 'pet', text)], true)
  const audio = FakeAudio.instances[0]
  audio.start(0.96) // 总时长 0.96s = 0.4s 缓冲 + 7 字 × 80ms
  assert.equal(voice.voiceDisplayText('s1', text), '')
  await sleep(Math.max(0, voice.VOICE_PREROLL_MS - 80))
  assert.equal(voice.voiceDisplayText('s1', text), '', '缓冲期间仍不露字')
  await waitFor(() => {
    const n = voice.voiceDisplayText('s1', text).length
    return n >= 2 && n < text.length
  }, 1500)
  const partial = voice.voiceDisplayText('s1', text)
  assert.ok(partial.length >= 2 && partial.length < text.length, `应当显示了一部分，而不是全文：${partial}`)
  voice.applyVoiceConfig(false, true)
  assert.equal(voice.isVoiceHidden('s1'), false)
  assert.equal(voice.voiceDisplayText('s1', text), text)
  assert.equal(voice.getVoiceSnapshot().preparing, 0)
  assert.equal(voice.getVoiceSnapshot().autoRead, false)
  audio.end()
  assert.equal(voice.getVoiceSnapshot().status, 'idle')
  assert.equal(voice.getVoiceSnapshot().currentId, null)

  // 还在等合成时关闭自动朗读：取消这次等待，气泡立即显示全文。
  voice.applyVoiceConfig(true, true)
  voice.voiceSyncMessages('pet-stop2', [], true)
  const t2 = '还在合成时就关掉。'
  voice.voiceSyncMessages('pet-stop2', [msg('s2', 'pet', t2)], true)
  assert.equal(voice.isVoiceHidden('s2'), true)
  assert.equal(voice.getVoiceSnapshot().status, 'loading')
  const plays = FakeAudio.playCalls.length
  voice.applyVoiceConfig(false, true)
  assert.equal(voice.isVoiceHidden('s2'), false)
  assert.equal(voice.voiceDisplayText('s2', t2), t2)
  assert.equal(voice.getVoiceSnapshot().status, 'idle')
  assert.equal(voice.getVoiceSnapshot().currentId, null)
  assert.equal(voice.getVoiceSnapshot().preparing, 0)
  assert.equal(FakeAudio.playCalls.length, plays)
  // 旧请求即使后来完成也不能偷偷自动播放。
  audio.start(0.2)
  assert.equal(voice.getVoiceSnapshot().status, 'idle')
  assert.equal(voice.getVoiceSnapshot().currentId, null)

  // 正在逐字时手动停止：剩余的字立即全部出现。
  voice.applyVoiceConfig(true, true)
  voice.voiceSyncMessages('pet-stop3', [], true)
  const t3 = '手动停下也没关系。' // 9 字素
  voice.voiceSyncMessages('pet-stop3', [msg('s3', 'pet', t3)], true)
  audio.start(1.12) // 总时长 1.12s = 0.4s 缓冲 + 9 字 × 80ms
  assert.equal(voice.isVoiceHidden('s3'), true, '开头缓冲期间仍隐藏')
  await waitFor(() => voice.voiceDisplayText('s3', t3).length >= 2, 1500)
  assert.equal(voice.isVoiceHidden('s3'), false)
  assert.ok(voice.voiceDisplayText('s3', t3).length < t3.length)
  voice.stopVoice()
  assert.equal(voice.voiceDisplayText('s3', t3), t3)
  assert.equal(voice.getVoiceSnapshot().status, 'idle')
  assert.equal(voice.getVoiceSnapshot().preparing, 0)
})

test('停止或失败时，队列里所有等待中的回复也立刻显示全文', async () => {
  voice.applyVoiceConfig(true, true)
  voice.voiceSyncMessages('pet-yield', [], true)
  const a = '排队的第一条。'
  const b = '排队的第二条。'
  voice.voiceSyncMessages('pet-yield', [msg('y1', 'pet', a), msg('y2', 'pet', b)], true)
  assert.equal(voice.getVoiceSnapshot().queued, 1)
  assert.equal(voice.isVoiceHidden('y1'), true)
  assert.equal(voice.isVoiceHidden('y2'), true)
  voice.stopVoice()
  assert.equal(voice.voiceDisplayText('y1', a), a)
  assert.equal(voice.voiceDisplayText('y2', b), b)
  assert.equal(voice.getVoiceSnapshot().preparing, 0)
  assert.equal(voice.getVoiceSnapshot().queued, 0)

  voice.applyVoiceConfig(true, true)
  voice.voiceSyncMessages('pet-yield2', [], true)
  const plays = FakeAudio.playCalls.length
  voice.voiceSyncMessages('pet-yield2', [msg('z1', 'pet', a), msg('z2', 'pet', b)], true)
  const audio = FakeAudio.instances[0]
  assert.equal(voice.isVoiceHidden('z1'), true)
  assert.equal(voice.isVoiceHidden('z2'), true)
  audio.error()
  assert.equal(voice.voiceDisplayText('z1', a), a)
  assert.equal(voice.voiceDisplayText('z2', b), b)
  assert.equal(voice.getVoiceSnapshot().queued, 0)
  assert.equal(voice.getVoiceSnapshot().preparing, 0)
  assert.equal(FakeAudio.playCalls.length, plays + 1)
})

test('开头静音缓冲期间手动停止：气泡立即显示全文，旧缓冲定时器被取消', async () => {
  voice.applyVoiceConfig(true, true)
  voice.voiceSyncMessages('pet-preroll-stop', [], true)
  const text = '缓冲期间就停下。'
  voice.voiceSyncMessages('pet-preroll-stop', [msg('ps1', 'pet', text)], true)
  const audio = FakeAudio.instances[0]
  audio.start(1.2) // 0.4s 缓冲 + 有效语音
  assert.equal(voice.getVoiceSnapshot().status, 'playing')
  await sleep(80)
  assert.equal(voice.voiceDisplayText('ps1', text), '', '缓冲未结束时仍隐藏')
  voice.stopVoice()
  assert.equal(voice.getVoiceSnapshot().status, 'idle')
  assert.equal(voice.voiceDisplayText('ps1', text), text)
  assert.equal(voice.getVoiceSnapshot().preparing, 0)
  await sleep(voice.VOICE_PREROLL_MS + 80)
  assert.equal(voice.voiceDisplayText('ps1', text), text, '被取消的缓冲定时器之后不能再改动文本')
  assert.equal(voice.getVoiceSnapshot().status, 'idle')
})

test('手动朗读保持原样：气泡从不隐藏，也不触发逐字', async () => {
  voice.applyVoiceConfig(false, true)
  voice.voiceSyncMessages('pet-manual', [], true)
  const text = '手动点朗读。'
  voice.voiceSyncMessages('pet-manual', [msg('man1', 'pet', text)], true)
  assert.equal(voice.isVoiceHidden('man1'), false)
  const before = FakeAudio.playCalls.length
  voice.toggleVoice('man1', 'pet-manual')
  const audio = FakeAudio.instances[0]
  assert.equal(FakeAudio.playCalls.length, before + 1)
  assert.equal(voice.getVoiceSnapshot().status, 'loading')
  assert.equal(voice.isVoiceHidden('man1'), false, '手动朗读不隐藏已经显示的气泡')
  assert.equal(voice.voiceDisplayText('man1', text), text)
  audio.start(0.3)
  assert.equal(voice.getVoiceSnapshot().status, 'playing')
  assert.equal(voice.voiceDisplayText('man1', text), text)
  voice.toggleVoice('man1', 'pet-manual') // 再点一次 = 停止
  assert.equal(voice.getVoiceSnapshot().status, 'idle')
  assert.equal(voice.voiceDisplayText('man1', text), text)
})
