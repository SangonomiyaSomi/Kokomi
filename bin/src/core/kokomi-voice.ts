// Kokomi voice bridge for OpenFish — local-only add-on, not part of upstream OpenFish.
//
// It turns one of her finished bubbles into a cached WAV by asking the loopback TTS service in
// the app's bundled local TTS service (resources/tts/tts_server.py). It never sends text to a third-party service: the only endpoint it calls
// is KOKOMI_TTS_URL (default http://127.0.0.1:9881). Set KOKOMI_TTS=0 to disable the add-on.
//
// The bubble text is read from OpenFish's own bubbles table by message id; the browser cannot submit
// arbitrary text for synthesis. Cache files live under <OPENFISH_HOME>/kokomi-voice/<bubbleId>.{wav,json}
// and every response is marked as synthetic speech.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { App } from '../types.ts'
import { t } from '../i18n/index.ts'

export const KOKOMI_VOICE_MAX_CHARS = 600
const DEFAULT_TTS_URL = 'http://127.0.0.1:9881'

export interface KokomiVoiceConfig { enabled: boolean; url: string; maxChars: number }

export interface KokomiVoiceMeta {
  schema: 1
  bubbleId: string
  textSha256: string
  textChars: number
  synthetic: true
  source: 'OpenFish + kokomi-tts'
  model: string | null
  voice: string | null
  requestId: string | null
  createdAt: number
  mime: 'audio/wav'
  bytes: number
}

export interface VoiceBubbleRow { id: string; role: string; text: string }

export class VoiceError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'VoiceError'
    this.status = status
    this.code = code
  }
}

export function voiceConfig(): KokomiVoiceConfig {
  const raw = String(process.env.KOKOMI_TTS_URL ?? '').trim()
  const url = (raw || DEFAULT_TTS_URL).replace(/\/+$/, '')
  const flag = String(process.env.KOKOMI_TTS ?? '1').trim().toLowerCase()
  const enabled = !['0', 'off', 'false', 'no'].includes(flag)
  return { enabled, url, maxChars: KOKOMI_VOICE_MAX_CHARS }
}

const dirOf = (app: App) => join(app.home, 'kokomi-voice')
const textHash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const validId = (id: string) => /^[A-Za-z0-9_-]{1,100}$/.test(id)
const isWav = (b: Buffer) => b.length > 44 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE'

function readCached(app: App, id: string, sha: string): { wav: Buffer; meta: KokomiVoiceMeta } | null {
  const dir = dirOf(app)
  const wavPath = join(dir, id + '.wav')
  const metaPath = join(dir, id + '.json')
  if (!existsSync(wavPath) || !existsSync(metaPath)) return null
  try {
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as KokomiVoiceMeta
    if (meta.bubbleId !== id || meta.textSha256 !== sha || meta.synthetic !== true) return null
    const wav = readFileSync(wavPath)
    if (!isWav(wav)) return null
    return { wav, meta }
  } catch {
    return null
  }
}

function writeAtomic(path: string, data: Buffer | string): void {
  const tmp = path + '.' + process.pid + '.' + Date.now() + '.tmp'
  writeFileSync(tmp, data)
  renameSync(tmp, path)
}

/** Ask the local TTS service whether it is reachable; never throws. */
export async function voiceStatus(): Promise<{ enabled: boolean; available: boolean; synthetic: true; maxChars: number; model: string | null }> {
  const c = voiceConfig()
  const out = { enabled: c.enabled, available: false, synthetic: true as const, maxChars: c.maxChars, model: null as string | null }
  if (!c.enabled) return out
  try {
    const r = await fetch(c.url + '/health', { signal: AbortSignal.timeout(1500) })
    if (!r.ok) return out
    const j = await r.json() as { ok?: boolean; synthetic?: boolean; model?: string; limits?: { max_chars?: number } }
    if (j.ok === true && j.synthetic === true) {
      out.available = true
      out.model = typeof j.model === 'string' ? j.model : null
      if (typeof j.limits?.max_chars === 'number' && j.limits.max_chars > 0) out.maxChars = Math.min(out.maxChars, j.limits.max_chars)
    }
  } catch { /* not running, starting up, or not reachable on loopback */ }
  return out
}

/**
 * Return the cached WAV for a finished pet bubble, or synthesize it through the loopback service first.
 * The text always comes from the database row, never from the caller.
 */
export async function getBubbleVoice(app: App, row: VoiceBubbleRow): Promise<{ wav: Buffer; meta: KokomiVoiceMeta; cached: boolean }> {
  const c = voiceConfig()
  if (!c.enabled) throw new VoiceError(503, 'voice_disabled', t('语音功能已关闭（KOKOMI_TTS=0）'))
  const id = String(row.id ?? '')
  const role = String(row.role ?? '')
  const text = String(row.text ?? '').trim()
  if (!validId(id)) throw new VoiceError(400, 'bad_id', t('消息编号不合法'))
  if (role !== 'pet') throw new VoiceError(400, 'not_pet', t('只有她的气泡可以被朗读'))
  const chars = Array.from(text).length
  if (!chars) throw new VoiceError(422, 'empty_text', t('这条气泡没有可以朗读的文字'))
  if (chars > c.maxChars) throw new VoiceError(422, 'text_too_long', t('单条语音最长 {max} 个字符', { max: c.maxChars }))

  const sha = textHash(text)
  const cached = readCached(app, id, sha)
  if (cached) return { wav: cached.wav, meta: cached.meta, cached: true }

  let r: Awaited<ReturnType<typeof fetch>>
  try {
    r = await fetch(c.url + '/v1/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(180_000),
    })
  } catch {
    throw new VoiceError(503, 'tts_unreachable', t('本机语音服务没有响应；请确认 TTS 模型文件已放入数据目录的 tts 文件夹（%USERPROFILE%\\.kokomi\\tts），然后重新打开 Kokomi'))
  }
  if (!r.ok) {
    let detail = ''
    try {
      const j = await r.json() as { error?: { message?: string } | string }
      detail = typeof j.error === 'string' ? j.error : String(j.error?.message ?? '')
    } catch { /* ignore unreadable error body */ }
    throw new VoiceError(r.status === 413 ? 422 : 503, 'tts_failed', t('语音服务未能合成这条消息') + (detail ? t('：{detail}', { detail: detail.slice(0, 120) }) : ''))
  }
  const mime = String(r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!['audio/wav', 'audio/x-wav', 'audio/wave'].includes(mime)) throw new VoiceError(503, 'bad_tts_response', t('语音服务返回的不是 WAV 音频'))
  if (String(r.headers.get('x-kokomi-synthetic') ?? '').toLowerCase() !== 'true') throw new VoiceError(503, 'unmarked_tts_response', t('语音服务没有标注「合成语音」，已拒绝使用'))
  const wav = Buffer.from(await r.arrayBuffer())
  if (!isWav(wav)) throw new VoiceError(503, 'bad_wav', t('语音服务返回的 WAV 无效'))

  const meta: KokomiVoiceMeta = {
    schema: 1,
    bubbleId: id,
    textSha256: sha,
    textChars: chars,
    synthetic: true,
    source: 'OpenFish + kokomi-tts',
    model: r.headers.get('x-kokomi-model'),
    voice: r.headers.get('x-kokomi-voice'),
    requestId: r.headers.get('x-kokomi-request-id'),
    createdAt: Date.now(),
    mime: 'audio/wav',
    bytes: wav.length,
  }
  const dir = dirOf(app)
  mkdirSync(dir, { recursive: true })
  writeAtomic(join(dir, id + '.wav'), wav)
  writeAtomic(join(dir, id + '.json'), JSON.stringify(meta, null, 2) + '\n')
  trimVoiceCache(app)
  return { wav, meta, cached: false }
}

// ---- voice preferences and cache management (Kokomi add-on) ----
export interface KokomiVoiceSettings { autoRead: boolean; cacheLimit: number }
export interface KokomiVoiceCacheStats { count: number; bytes: number; limit: number }
const DEFAULT_VOICE_SETTINGS: KokomiVoiceSettings = { autoRead: false, cacheLimit: 100 }
const MAX_VOICE_CACHE_LIMIT = 5000
const settingsFile = (app: App) => join(dirOf(app), 'settings.json')

function normalizeSettings(raw: unknown): KokomiVoiceSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const autoRead = r.autoRead === true
  let cacheLimit = Number(r.cacheLimit)
  if (!Number.isFinite(cacheLimit) || cacheLimit < 0) cacheLimit = DEFAULT_VOICE_SETTINGS.cacheLimit
  return { autoRead, cacheLimit: Math.min(MAX_VOICE_CACHE_LIMIT, Math.floor(cacheLimit)) }
}

export function readVoiceSettings(app: App): KokomiVoiceSettings {
  try {
    if (!existsSync(settingsFile(app))) return { ...DEFAULT_VOICE_SETTINGS }
    return normalizeSettings(JSON.parse(readFileSync(settingsFile(app), 'utf8')))
  } catch {
    return { ...DEFAULT_VOICE_SETTINGS }
  }
}

/** Update autoRead / cacheLimit. cacheLimit 0 means unlimited; unknown fields are rejected. */
export function updateVoiceSettings(app: App, patch: unknown): KokomiVoiceSettings {
  const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>
  const unknown = Object.keys(p).filter(k => !['autoRead', 'cacheLimit'].includes(k))
  if (unknown.length) throw new VoiceError(400, 'unsupported_fields', t('可修改的只有 autoRead 与 cacheLimit'))
  const next = { ...readVoiceSettings(app) }
  if ('autoRead' in p) {
    if (typeof p.autoRead !== 'boolean') throw new VoiceError(400, 'bad_autoRead', t('autoRead 必须是 true 或 false'))
    next.autoRead = p.autoRead
  }
  if ('cacheLimit' in p) {
    const n = p.cacheLimit
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > MAX_VOICE_CACHE_LIMIT) throw new VoiceError(400, 'bad_cacheLimit', t('cacheLimit 必须是 0–{max} 的整数（0 = 不限）', { max: MAX_VOICE_CACHE_LIMIT }))
    next.cacheLimit = n
  }
  mkdirSync(dirOf(app), { recursive: true })
  writeAtomic(settingsFile(app), JSON.stringify(next, null, 2) + '\n')
  trimVoiceCache(app, next.cacheLimit)
  return next
}

export function voiceCacheStats(app: App, settings = readVoiceSettings(app)): KokomiVoiceCacheStats {
  const dir = dirOf(app)
  let count = 0
  let bytes = 0
  if (existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.wav')) continue
      try { const st = statSync(join(dir, name)); if (st.isFile()) { count += 1; bytes += st.size } } catch { /* removed concurrently */ }
    }
  }
  return { count, bytes, limit: settings.cacheLimit }
}

/** Delete the oldest cached WAVs (with their .json) until at most limit remain. 0 = unlimited. */
export function trimVoiceCache(app: App, limit = readVoiceSettings(app).cacheLimit): number {
  if (limit <= 0) return 0
  const dir = dirOf(app)
  if (!existsSync(dir)) return 0
  const items: { name: string; mtime: number }[] = []
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.wav')) continue
      try { items.push({ name, mtime: statSync(join(dir, name)).mtimeMs }) } catch { /* skip */ }
    }
  } catch { return 0 }
  if (items.length <= limit) return 0
  items.sort((a, b) => a.mtime - b.mtime)
  let removed = 0
  for (let i = 0; i < items.length - limit; i++) {
    const name = items[i].name
    try {
      unlinkSync(join(dir, name))
      try { unlinkSync(join(dir, name.replace(/\.wav$/, '.json'))) } catch { /* companion meta may be absent */ }
      removed += 1
    } catch { /* locked by a Range request on Windows: leave it and move on */ }
  }
  return removed
}

/** Remove all cached speech (not the settings file). Returns how many WAVs were deleted. */
export function clearVoiceCache(app: App): number {
  const dir = dirOf(app)
  if (!existsSync(dir)) return 0
  let removed = 0
  for (const name of readdirSync(dir)) {
    if (name === 'settings.json') continue
    if (!(name.endsWith('.wav') || name.endsWith('.json') || name.endsWith('.tmp'))) continue
    try {
      unlinkSync(join(dir, name))
      if (name.endsWith('.wav')) removed += 1
    } catch { /* keep going */ }
  }
  return removed
}

export async function voiceSettingsView(app: App) {
  const settings = readVoiceSettings(app)
  return { settings, cache: voiceCacheStats(app, settings), tts: await voiceStatus(), synthetic: true as const }
}
