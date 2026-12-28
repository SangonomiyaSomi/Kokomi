import { useCallback, useEffect, useState } from 'react'
import { t } from '../i18n.ts'
import { useStore } from '../store.ts'
import { applyVoiceConfig, toggleVoice, voiceEligible, TTS_READY_EVENT } from './voicePlayer.ts'
import './voice.css'

/**
 * 心海语音设置（设置 → 心海，内嵌区块，不再从聊天页右上角弹出）。
 * 本机合成语音：autoRead / cacheLimit 存在服务端 <home>/kokomi-voice/settings.json；缓存文件也在这里。
 */
interface VoiceTts { enabled?: boolean; available?: boolean; maxChars?: number; model?: string | null }
interface VoiceCache { count: number; bytes: number; limit: number }
interface VoiceData {
  settings: { autoRead: boolean; cacheLimit: number }
  cache: VoiceCache
  tts: VoiceTts
}
type ApiReply = VoiceData & { error?: string; message?: string; removed?: number }
const CACHE_CHOICES = [20, 50, 100, 200, 500, 0]

const ttsUp = (d: Pick<VoiceData, 'tts'>) => d.tts.enabled !== false && d.tts.available === true
const formatBytes = (n: number) => {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
const errText = (j: ApiReply | null, status: number, fallback: string) => j?.error || j?.message || t('{fallback}（HTTP {status}）', { fallback, status })

export function KokomiVoiceSection({ petId }: { petId: string }) {
  const messages = useStore(s => s.messages)
  const [data, setData] = useState<VoiceData | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const base = `/api/voice/settings?pet=${encodeURIComponent(petId)}`

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const r = await fetch(base, { credentials: 'same-origin' })
      const j = await r.json().catch(() => null) as ApiReply | null
      if (!r.ok || !j?.settings || !j.cache || !j.tts) throw new Error(errText(j, r.status, t('读取语音设置失败')))
      setData(j)
      applyVoiceConfig(j.settings.autoRead === true, ttsUp(j))
    } catch (e) {
      setError(e instanceof Error ? e.message : t('读取语音设置失败'))
    } finally {
      setLoading(false)
    }
  }, [base])

  // 进入设置页（或切换了心海）就读取；这里不再有“打开弹窗”这个前提。
  useEffect(() => {
    setNotice(null)
    setError(null)
    setData(null)
    void load()
  }, [load])

  // 第五轮：桌面壳在本地 TTS 延后就绪时派发 kokomi:tts-ready（不整页刷新）。
  // 设置页此时若正显示着，重新读取一次，让「本机语音已连接 / 未连接」和试听按钮自动跟上；
  // 不在设置页时由 voicePlayer.installTtsReadyBridge 的全局监听负责刷新聊天里的朗读按钮。
  useEffect(() => {
    const onReady = () => { void load() }
    window.addEventListener(TTS_READY_EVENT, onReady)
    return () => window.removeEventListener(TTS_READY_EVENT, onReady)
  }, [load])

  // 试听对象：她最近一条可以朗读的气泡（本地失败气泡与超过 600 字的跳过）。
  const testMsg = [...messages].reverse().find(m => m.role === 'pet' && !m.local && voiceEligible(m.text))

  const save = async (patch: Partial<VoiceData['settings']>) => {
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const r = await fetch(base, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const j = await r.json().catch(() => null) as ApiReply | null
      if (!r.ok || !j?.settings || !j.cache || !j.tts) throw new Error(errText(j, r.status, t('保存语音设置失败')))
      setData(j)
      applyVoiceConfig(j.settings.autoRead === true, ttsUp(j))
      setNotice(t('已保存，立即生效'))
    } catch (e) {
      setError(e instanceof Error ? e.message : t('保存语音设置失败'))
    } finally {
      setBusy(false)
    }
  }

  const clearCache = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const r = await fetch(`/api/voice/cache/clear?pet=${encodeURIComponent(petId)}`, { method: 'POST', credentials: 'same-origin' })
      const j = await r.json().catch(() => null) as ApiReply | null
      if (!r.ok || !j) throw new Error(errText(j, r.status, t('清空缓存失败')))
      setData(j)
      applyVoiceConfig(j.settings.autoRead === true, ttsUp(j))
      setNotice(t('已清空 {n} 条语音缓存', { n: j.removed ?? 0 }))
    } catch (e) {
      setError(e instanceof Error ? e.message : t('清空缓存失败'))
    } finally {
      setBusy(false)
    }
  }

  const up = data ? ttsUp(data) : false
  const choices = data && !CACHE_CHOICES.includes(data.settings.cacheLimit)
    ? [...CACHE_CHOICES, data.settings.cacheLimit].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b))
    : CACHE_CHOICES

  return (
    <section className="set-section voice-settings" id="s-voice" data-act="voice-settings" aria-labelledby="s-voice-h">
      <h2 id="s-voice-h" tabIndex={-1}>{t('心海语音设置')}</h2>
      <p className="set-desc">{t('她的声音由这台电脑上的心海模型合成。开启自动朗读后，新回复会先在本机合成语音，合成完成后再和声音一起逐字出现。')}</p>

      {data && (
        <>
          <div className={'voice-tts ' + (up ? 'is-up' : 'is-down')} role="status" data-voice-tts={up ? 'up' : 'down'}>
            <span className="voice-tts-dot" aria-hidden="true" />
            <div>
              <strong>{up ? t('本机语音已连接') : data.tts.enabled === false ? t('语音功能已关闭（KOKOMI_TTS=0）') : t('本机语音未连接')}</strong>
              <span>{up
                ? t('模型 {model} · 单次最多 {max} 字 · 只在这台电脑上合成', { model: data.tts.model || 'kokomi-v5turbo', max: data.tts.maxChars || 600 })
                : t('请把 TTS 模型文件放入数据目录的 tts 文件夹（%USERPROFILE%\\.kokomi\\tts；四组权重与参考音色），放好后重新打开 Kokomi 或点“刷新”。')}</span>
            </div>
            <button type="button" className="voice-ghost" onClick={() => void load()} disabled={busy || loading}>{t('刷新')}</button>
          </div>

          <label className="voice-option">
            <span>
              <strong>{t('自动朗读新回复')}</strong>
              <small>{t('她新发出的回复会先在本机合成语音，合成完成后才随语音同步逐字出现；历史记录、超过 600 字的消息与本地失败气泡不会自动读。关闭后立即显示文字并清空待播队列。若浏览器拦截自动播放，点一次气泡下的「朗读」即可解锁。')}</small>
            </span>
            <input type="checkbox" role="switch" className="voice-switch" aria-label={t('自动朗读新回复')} checked={data.settings.autoRead}
              disabled={busy} onChange={e => void save({ autoRead: e.target.checked })} />
          </label>

          <label className="voice-option">
            <span>
              <strong>{t('语音缓存上限')}</strong>
              <small>{t('合成成功的 WAV 会缓存在这台电脑上供重复播放；超出上限时先清理最早的，只删缓存、不动聊天记录。0 表示不限制。')}</small>
            </span>
            <select className="voice-select" aria-label={t('语音缓存上限')} value={data.settings.cacheLimit} disabled={busy}
              onChange={e => void save({ cacheLimit: Number(e.target.value) })}>
              {choices.map(n => <option key={n} value={n}>{n === 0 ? t('不限') : t('{n} 条', { n })}</option>)}
            </select>
          </label>

          <div className="voice-cache-card" data-voice-cache>
            <div>
              <span className="voice-cache-label">{t('已缓存语音')}</span>
              <strong className="num">{data.cache.count}<small> {t('条 · {size}', { size: formatBytes(data.cache.bytes) })}</small></strong>
              <small>{t('当前上限：{limit}', { limit: data.cache.limit === 0 ? t('不限') : t('{n} 条', { n: data.cache.limit }) })}</small>
            </div>
            <button type="button" className="voice-danger" onClick={() => void clearCache()} disabled={busy || data.cache.count === 0}>{t('清空缓存')}</button>
          </div>

          <div className="voice-actions">
            <button type="button" className="voice-primary" onClick={() => { if (testMsg) toggleVoice(testMsg.id, petId) }}
              disabled={!testMsg || !up} title={testMsg ? t('播放她最近一条回复（合成语音）') : t('还没有可朗读的她的回复')}>
              {t('试听最近一条')}
            </button>
            <span className="voice-action-hint">{testMsg ? t('试听会播放她最近一条不超过 600 字的回复；再次点击可停止。') : t('等她在聊天里回复一条不超过 600 字的消息后，就可以在这里试听了。')}</span>
          </div>

          {notice && <p className="voice-ok" role="status">{notice}</p>}
          {error && <p className="voice-alert" role="alert">{error}</p>}
          <p className="voice-foot">{t('语音由本机 GPT-SoVITS 心海模型合成，是合成语音、不是原声录音；服务只监听 127.0.0.1，不需要联网。模型 Key 与她的角色人设请到「设置 → 模型 / 心海」里管理。')}</p>
        </>
      )}
      {!data && loading && <p className="voice-note" role="status">{t('正在读取语音设置…')}</p>}
      {!data && !loading && error && (
        <div className="voice-fail" role="alert">
          <p className="voice-alert">{error}</p>
          <button type="button" className="voice-ghost" onClick={() => void load()}>{t('重新读取')}</button>
        </div>
      )}
    </section>
  )
}
