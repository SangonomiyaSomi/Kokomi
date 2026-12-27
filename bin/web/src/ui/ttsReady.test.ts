// 第五轮 · TTS 延后就绪协议单测：kokomi:tts-ready → 重新读取 /api/voice/settings → 朗读按钮自动可用；
// 处理器只注册一次、可清理；不 location.reload()、不触发任何朗读/队列。
// 运行：cd bin/web && node --test src/ui/ttsReady.test.ts
import { after, test } from 'node:test'
import assert from 'node:assert/strict'

// ---- 浏览器环境替身（必须在调用 voicePlayer 的桥函数前安装；该模块顶层不读 window/fetch）----
const windowTarget = new EventTarget()
let fetchMode: 'down' | 'pending' | 'up' | 'off' = 'down'
const fetchLog: Array<{ url: string; cache: string | undefined }> = []
let reloadCalls = 0

const g = globalThis as unknown as Record<string, unknown>
const prev = { window: g.window, fetch: g.fetch, location: g.location }
g.window = windowTarget
g.location = { reload: () => { reloadCalls += 1 }, href: 'http://127.0.0.1:0/' }
g.fetch = async (input: unknown, init?: { cache?: string }) => {
  const url = typeof input === 'string' ? input : String(input)
  fetchLog.push({ url, cache: init?.cache })
  if (fetchMode === 'down') return new Response('nope', { status: 503 })
  const body = fetchMode === 'up'
    ? { settings: { autoRead: true, cacheLimit: 100 }, cache: { count: 0, bytes: 0, limit: 100 }, tts: { enabled: true, available: true, model: 'kokomi-v5turbo', maxChars: 600 } }
    : fetchMode === 'off'
      ? { settings: { autoRead: false, cacheLimit: 100 }, cache: { count: 0, bytes: 0, limit: 100 }, tts: { enabled: false, available: false } }
      : { settings: { autoRead: true, cacheLimit: 100 }, cache: { count: 0, bytes: 0, limit: 100 }, tts: { enabled: true, available: false } }
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

const voice = await import('./voicePlayer.ts')

async function waitFor(cond: () => boolean, timeoutMs = 6000, intervalMs = 15): Promise<void> {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out')
    await new Promise((r) => setTimeout(r, intervalMs))
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// test() 只注册用例、不会在这里 await；因此在 after() 里（全部用例跑完后）才恢复全局替身。
after(() => {
  for (const k of ['window', 'fetch', 'location'] as const) {
    if (prev[k] === undefined) delete g[k]
    else g[k] = prev[k]
  }
})

{
  test('初始加载失败：ready=true 但 ttsAvailable=false；收到 kokomi:tts-ready 后自动变为可用，不 reload、不触发朗读', async () => {
    assert.equal(voice.TTS_READY_EVENT, 'kokomi:tts-ready')
    assert.deepEqual([...voice.TTS_READY_RETRY_DELAYS_MS], [0, 700, 1600])
    fetchMode = 'down'
    await voice.loadVoiceConfig()
    assert.equal(voice.getVoiceSnapshot().ready, true)
    assert.equal(voice.getVoiceSnapshot().ttsAvailable, false)
    assert.equal(voice.getVoiceSnapshot().autoRead, false)
    assert.equal(fetchLog.length, 1)
    assert.equal(fetchLog[0].url, '/api/voice/settings')
    assert.equal(fetchLog[0].cache, 'no-store')
    assert.equal(voice.lastVoiceRefresh(), null)

    // 只注册一次：重复调用返回同一个清理函数，只挂一个监听
    const disposeA = voice.installTtsReadyBridge()
    const disposeB = voice.installTtsReadyBridge()
    assert.equal(disposeA, disposeB)

    // 本地 TTS 后来就绪 → 壳派发 window 的 CustomEvent('kokomi:tts-ready')
    fetchMode = 'up'
    windowTarget.dispatchEvent(new Event('kokomi:tts-ready'))
    await waitFor(() => voice.getVoiceSnapshot().ttsAvailable === true)
    assert.equal(voice.getVoiceSnapshot().ready, true)
    assert.equal(voice.getVoiceSnapshot().autoRead, true)
    assert.equal(fetchLog.length, 2, 'one refresh per event, stopping as soon as available')
    assert.equal(reloadCalls, 0, 'never location.reload()')
    const last = voice.lastVoiceRefresh()
    assert.ok(last && last.ok && last.available && last.enabled && last.reason === 'kokomi:tts-ready')
    // 刷新状态不会触发任何朗读：播放器仍空闲，没有队列、没有 currentId
    assert.equal(voice.getVoiceSnapshot().status, 'idle')
    assert.equal(voice.getVoiceSnapshot().currentId, null)
    assert.equal(voice.getVoiceSnapshot().queued, 0)

    // 再次派发（假设壳重复通知）→ 重新读取但结果幂等、仍不 reload
    windowTarget.dispatchEvent(new Event('kokomi:tts-ready'))
    await waitFor(() => fetchLog.length === 3)
    assert.equal(voice.getVoiceSnapshot().ttsAvailable, true)
    assert.equal(reloadCalls, 0)

    // 清理后不再响应同一个事件
    disposeA()
    windowTarget.dispatchEvent(new Event('kokomi:tts-ready'))
    await sleep(60)
    assert.equal(fetchLog.length, 3, 'disposed handler must not run again')
    // 清理后可以重新安装（HMR 场景），监听又生效
    const disposeC = voice.installTtsReadyBridge()
    windowTarget.dispatchEvent(new Event('kokomi:tts-ready'))
    await waitFor(() => fetchLog.length === 4)
    assert.equal(voice.getVoiceSnapshot().ttsAvailable, true)
    disposeC()
    windowTarget.dispatchEvent(new Event('kokomi:tts-ready'))
    await sleep(60)
    assert.equal(fetchLog.length, 4)
  })

  test('TTS 已启用但服务刚起还没报 available：按 0 / 700 / 1600ms 重试，就绪后自动变可用；enabled=false 不重试', async () => {
    const dispose = voice.installTtsReadyBridge()
    fetchMode = 'pending'
    const before = fetchLog.length
    windowTarget.dispatchEvent(new Event('kokomi:tts-ready'))
    await waitFor(() => voice.getVoiceSnapshot().ttsAvailable === false)
    await sleep(850) // 第一次（立即）+ 第二次（约 700ms）都还是 pending
    assert.equal(voice.getVoiceSnapshot().ttsAvailable, false)
    assert.ok(fetchLog.length >= before + 2 && fetchLog.length <= before + 3, `expected retries, got ${fetchLog.length - before}`)
    fetchMode = 'up' // 第三次尝试（约 2300ms）时本地 TTS 已经就绪
    await waitFor(() => voice.getVoiceSnapshot().ttsAvailable === true, 5000)
    assert.equal(fetchLog.length, before + 3, 'stops retrying after available')
    assert.equal(reloadCalls, 0)

    // 明确关闭（KOKOMI_TTS=0）：只读一次，不再等待重试
    fetchMode = 'off'
    const beforeOff = fetchLog.length
    windowTarget.dispatchEvent(new Event('kokomi:tts-ready'))
    await waitFor(() => voice.getVoiceSnapshot().ttsAvailable === false)
    await waitFor(() => fetchLog.length === beforeOff + 1)
    await sleep(950)
    assert.equal(fetchLog.length, beforeOff + 1, 'disabled TTS is not retried')
    assert.equal(voice.getVoiceSnapshot().ttsAvailable, false)
    assert.equal(voice.getVoiceSnapshot().autoRead, false)
    assert.equal(voice.getVoiceSnapshot().status, 'idle')
    assert.equal(voice.getVoiceSnapshot().currentId, null)
    assert.equal(reloadCalls, 0)
    dispose()
  })

  test('已经可用时一次刷新失败不会把朗读按钮降级', async () => {
    const dispose = voice.installTtsReadyBridge()
    fetchMode = 'up'
    await voice.loadVoiceConfig()
    assert.equal(voice.getVoiceSnapshot().ttsAvailable, true)
    fetchMode = 'down'
    await voice.loadVoiceConfig()
    assert.equal(voice.getVoiceSnapshot().ttsAvailable, true, 'a transient failed refresh keeps the controls up')
    assert.equal(voice.getVoiceSnapshot().ready, true)
    assert.equal(reloadCalls, 0)
    dispose()
  })
}
