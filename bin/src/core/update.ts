import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { UpdateInfo } from '../types.ts'
import { kvGet, kvSet } from './db.ts'
import type { CoreHub } from './hub.ts'

/**
 * Kokomi 自己的公开发布源：SangonomiyaSomi/Kokomi 的 GitHub releases 列表。
 * - 不请求上游 OpenFish：否则 0.1.0-alpha.1 会被当成比上游 0.7.x 旧，提示安装原作者版本；
 * - 不请求私有仓库 SangonomiyaSomi/SangonomiyaKokomi：未认证访问会 404。
 * 列表接口本身包含 prerelease，draft 在解析时忽略，最终按 semver 选最高版本。
 */
const RELEASES_API_URL = 'https://api.github.com/repos/SangonomiyaSomi/Kokomi/releases?per_page=30'
/** 离线 / 异常时的兜底地址：Kokomi 的 releases 页面。 */
const RELEASES_URL = 'https://github.com/SangonomiyaSomi/Kokomi/releases'
/**
 * 更新缓存的来源标记。它只写入 `update_cache_json` 的 JSON，不进入 UpdateInfo 结构。
 * 读取缓存时必须严格等于它；旧版本写入的无标记缓存、旧源（OpenFish / 私有仓库）的缓存一律忽略，
 * 避免陈旧版本号或别的仓库的版本号触发错误的升级提示。
 */
const CACHE_SOURCE = 'github:SangonomiyaSomi/Kokomi'
/** GitHub API 要求的 User-Agent（使用应用自身名称 Kokomi）。 */
const USER_AGENT = 'Kokomi'
/** GitHub API 推荐的 JSON 媒体类型。 */
const ACCEPT = 'application/vnd.github+json'
/**
 * 更新检查总开关：恒为 true，真实请求 Kokomi 公开仓库并解析 releases 列表。
 * 仅作为应急静默开关保留（改为 false 时不请求 GitHub、不读写更新缓存，/api/update 安静返回「已是最新」）。
 */
export const UPDATE_CHECKS_ENABLED: boolean = true
const CACHE_TTL_MS = 6 * 60 * 60 * 1000 // 6 hours
const DEFAULT_TIMEOUT_MS = 4000
const MAX_RELEASE_NOTES_CHARS = 1200
const CACHE_KEY = 'update_cache_json'
const DISMISSED_KEY = 'update_dismissed'

const memCache = new WeakMap<DatabaseSync, UpdateInfo>()
let cachedAppVersion: string | null = null

function normalizeVersion(v: string): string {
  return String(v ?? '')
    .trim()
    .replace(/^v/i, '')
}

interface ParsedVersion {
  core: [number, number, number]
  prerelease: string[]
}

/** 核心版本的一段：非纯数字或缺失的段按 0 处理（保持旧实现的宽容行为：'abc' 等价 '0.0.0'，'1.2' 等价 '1.2.0'）。 */
function parseCorePart(raw: string | undefined): number {
  if (!raw || !/^\d+$/.test(raw)) return 0
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

/**
 * 把版本字符串解析为 semver 的「核心版本 + 预发布标识符」。
 * - 忽略前导 `v`（宽容处理实际 tag，如 `v0.1.0-alpha.1`）；
 * - 忽略 build 元数据（`+` 之后，按 SemVer 2.0.0 不参与优先级比较）；
 * - 第一个 `-` 之后是预发布标识符（按 `.` 分隔）；没有 `-` 时是正式版。
 */
function parseSemver(v: string): ParsedVersion {
  let s = normalizeVersion(v)
  const plus = s.indexOf('+')
  if (plus >= 0) s = s.slice(0, plus)
  const dash = s.indexOf('-')
  const coreRaw = dash >= 0 ? s.slice(0, dash) : s
  const preRaw = dash >= 0 ? s.slice(dash + 1) : ''
  const parts = coreRaw.split('.')
  return {
    core: [parseCorePart(parts[0]), parseCorePart(parts[1]), parseCorePart(parts[2])],
    prerelease: preRaw ? preRaw.split('.') : [],
  }
}

/** 比较单个预发布标识符：纯数字按数值比较，非数字按 ASCII 字典序比较，纯数字标识符低于非数字标识符。 */
function comparePrereleaseIdentifier(a: string, b: string): number {
  const aNumeric = /^\d+$/.test(a)
  const bNumeric = /^\d+$/.test(b)
  if (aNumeric && bNumeric) {
    // 去掉前导零后按「长度 + 字典序」比较，等价于数值比较，又不受超长数字溢出影响。
    const x = a.replace(/^0+(?=\d)/, '')
    const y = b.replace(/^0+(?=\d)/, '')
    if (x === y) return 0
    if (x.length !== y.length) return x.length < y.length ? -1 : 1
    return x < y ? -1 : 1
  }
  if (aNumeric !== bNumeric) return aNumeric ? -1 : 1
  if (a === b) return 0
  return a < b ? -1 : 1
}

/** 比较预发布部分（SemVer 2.0.0 §11）：没有预发布标识符的正式版高于同一核心版本的任何预发布版。 */
function comparePrerelease(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) {
    if (a.length === 0 && b.length === 0) return 0
    return a.length === 0 ? 1 : -1
  }
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const diff = comparePrereleaseIdentifier(a[i], b[i])
    if (diff !== 0) return diff
  }
  // 前缀全部相同：标识符更少的版本更低（1.0.0-alpha < 1.0.0-alpha.1）。
  if (a.length === b.length) return 0
  return a.length < b.length ? -1 : 1
}

/**
 * 按 SemVer 2.0.0 比较两个版本号（返回 1 表示 a > b，-1 表示 a < b，0 表示相等或两者都无法解析出有效核心版本）。
 * - 忽略前导 `v` 与 build 元数据（`+` 之后）；
 * - 依次比较 major / minor / patch；
 * - 核心版本相同时：带预发布标识符的版本低于正式版（0.1.0-alpha.1 < 0.1.0-alpha.2 < 0.1.0）；
 * - 预发布标识符逐个比较：纯数字按数值、非数字按 ASCII 字典序，数值标识符低于字母数字标识符，前缀相同者更少更低。
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  for (let i = 0; i < 3; i++) {
    if (pa.core[i] > pb.core[i]) return 1
    if (pa.core[i] < pb.core[i]) return -1
  }
  return comparePrerelease(pa.prerelease, pb.prerelease)
}

/** Read root package.json version (cached). */
export function readAppVersion(): string {
  if (cachedAppVersion) return cachedAppVersion
  try {
    const raw = readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
    const parsed = JSON.parse(raw) as { version?: unknown }
    if (typeof parsed?.version === 'string' && parsed.version.trim()) {
      cachedAppVersion = parsed.version.trim()
      return cachedAppVersion
    }
  } catch {}
  // 仅当 bin/package.json 读不到时的兜底；与 package.json 的 version 保持一致，不再回退到上游旧版本号。
  cachedAppVersion = '0.1.0-alpha.2'
  return cachedAppVersion
}

function safeKvGet(db: DatabaseSync, key: string): string | undefined {
  try {
    return kvGet(db, key)
  } catch {
    return undefined
  }
}

function safeKvSet(db: DatabaseSync, key: string, value: string): void {
  try {
    kvSet(db, key, value)
  } catch {}
}

function readDismissed(db: DatabaseSync): string {
  return normalizeVersion(safeKvGet(db, DISMISSED_KEY) ?? '')
}

const ERROR_STATUSES: ReadonlyArray<UpdateInfo['status']> = ['update_available', 'up_to_date', 'offline', 'error']

function readCached(db: DatabaseSync): UpdateInfo | null {
  const fromMem = memCache.get(db)
  if (fromMem) return fromMem
  const raw = safeKvGet(db, CACHE_KEY)
  if (!raw) return null
  try {
    const p = JSON.parse(raw) as Partial<UpdateInfo> & { source?: unknown }
    if (!p || typeof p !== 'object') return null
    // 缓存来源隔离：只信任当前版本写下的、带 Kokomi 公开源标记的缓存。
    // 旧版本写入的无标记缓存、旧源标记缓存（OpenFish / 私有仓库）与结构不符的缓存一律忽略。
    if (p.source !== CACHE_SOURCE) return null
    if (
      typeof p.latestVersion === 'string' &&
      p.latestVersion.length > 0 &&
      typeof p.releaseUrl === 'string' &&
      p.releaseUrl.length > 0 &&
      typeof p.checkedAt === 'number' &&
      Number.isFinite(p.checkedAt)
    ) {
      const info: UpdateInfo = {
        currentVersion: typeof p.currentVersion === 'string' ? p.currentVersion : readAppVersion(),
        latestVersion: normalizeVersion(p.latestVersion),
        hasUpdate: !!p.hasUpdate,
        dismissed: !!p.dismissed,
        status: ERROR_STATUSES.includes(p.status as UpdateInfo['status']) ? (p.status as UpdateInfo['status']) : 'up_to_date',
        releaseUrl: p.releaseUrl,
        ...(typeof p.releaseNotes === 'string' && p.releaseNotes ? { releaseNotes: p.releaseNotes.slice(0, MAX_RELEASE_NOTES_CHARS) } : {}),
        ...(typeof p.publishedAt === 'string' && p.publishedAt ? { publishedAt: p.publishedAt } : {}),
        checkedAt: p.checkedAt,
      }
      memCache.set(db, info)
      return info
    }
  } catch {}
  return null
}

function writeCached(db: DatabaseSync, info: UpdateInfo): void {
  memCache.set(db, info)
  // 缓存 JSON = UpdateInfo 字段 + 来源标记；内存缓存与返回值仍是纯 UpdateInfo 结构，不改动 UI 契约。
  safeKvSet(db, CACHE_KEY, JSON.stringify({ ...info, source: CACHE_SOURCE }))
}

function decorate(info: UpdateInfo, currentVersion: string, dismissedVer: string, offlineFallback = false): UpdateInfo {
  const latestVersion = info.latestVersion ? normalizeVersion(info.latestVersion) : null
  const hasUpdate = !!latestVersion && compareSemver(latestVersion, currentVersion) > 0
  const dismissed = !!latestVersion && dismissedVer === latestVersion
  return {
    ...info,
    currentVersion,
    latestVersion,
    hasUpdate,
    dismissed,
    status: hasUpdate ? 'update_available' : offlineFallback ? 'offline' : 'up_to_date',
  }
}

export function dismissUpdate(hub: Pick<CoreHub, 'db'>, version: string): void {
  safeKvSet(hub.db, DISMISSED_KEY, normalizeVersion(version))
}

interface ReleaseCandidate {
  version: string
  releaseUrl: string
  releaseNotes?: string
  publishedAt?: string
}

/** GitHub releases 列表条目中我们关心的字段（其余字段忽略）。 */
interface GithubReleaseLike {
  tag_name?: unknown
  html_url?: unknown
  body?: unknown
  published_at?: unknown
  /** draft 为真时忽略；prerelease 字段不参与过滤（prerelease 同样是合法候选）。 */
  draft?: unknown
  prerelease?: unknown
}

/** 可识别为 semver tag 的形态：1~3 段数字核心 + 可选预发布 + 可选 build 元数据。 */
const SEMVER_TAG_RE = /^\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

/**
 * 从 GitHub releases 列表中选出 semver 最高的一个：
 * - 响应必须是数组（旧版 `/releases/latest` 的单对象格式不接受）；
 * - 忽略 draft；prerelease 保留为候选（是否比当前版本新由 semver 决定）；
 * - 跳过 tag 缺失或无法解析为 semver 的条目；
 * - 版本并列时保留列表中靠前的一条（GitHub 默认按创建时间倒序返回）。
 */
function pickLatestRelease(data: unknown): ReleaseCandidate | null {
  if (!Array.isArray(data)) return null
  let best: ReleaseCandidate | null = null
  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const r = item as GithubReleaseLike
    if (r.draft) continue
    if (typeof r.tag_name !== 'string') continue
    const version = normalizeVersion(r.tag_name)
    if (!SEMVER_TAG_RE.test(version)) continue
    if (best && compareSemver(version, best.version) <= 0) continue
    const rawNotes = typeof r.body === 'string' ? r.body.trim() : ''
    const releaseUrl = typeof r.html_url === 'string' && /^https?:\/\//i.test(r.html_url) ? r.html_url : RELEASES_URL
    const publishedAt = typeof r.published_at === 'string' && r.published_at.trim() ? r.published_at.trim() : undefined
    best = {
      version,
      releaseUrl,
      ...(rawNotes ? { releaseNotes: rawNotes.slice(0, MAX_RELEASE_NOTES_CHARS) } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    }
  }
  return best
}

export async function checkForUpdate(
  hub: Pick<CoreHub, 'db'>,
  opts?: { force?: boolean; currentVersion?: string; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<UpdateInfo> {
  const currentVersion = normalizeVersion(opts?.currentVersion ?? readAppVersion()) || readAppVersion()
  if (!UPDATE_CHECKS_ENABLED) {
    // 应急静默开关：不请求 GitHub、不消费/写入缓存，安静返回「已是最新」。
    return {
      currentVersion,
      latestVersion: null,
      hasUpdate: false,
      dismissed: false,
      status: 'up_to_date',
      releaseUrl: RELEASES_URL,
      checkedAt: Date.now(),
    }
  }
  const now = Date.now()
  const dismissedVer = readDismissed(hub.db)
  const cached = readCached(hub.db)

  if (cached && !opts?.force && now - cached.checkedAt < CACHE_TTL_MS) {
    return decorate(cached, currentVersion, dismissedVer, false)
  }

  // 失败（离线/超时/HTTP 错误/坏 JSON/响应里没有可用 release）时的回退：
  // 有「当前源写入的」缓存就沿用其最新版本号并按当前版本重新判定；否则返回 offline 与 Kokomi 兜底地址。
  const fallback = (): UpdateInfo => {
    if (cached) return decorate(cached, currentVersion, dismissedVer, true)
    return {
      currentVersion,
      latestVersion: null,
      hasUpdate: false,
      dismissed: false,
      status: 'offline',
      releaseUrl: RELEASES_URL,
      checkedAt: now,
    }
  }

  const fetchFn = opts?.fetchImpl ?? globalThis.fetch
  if (typeof fetchFn !== 'function') return fallback()

  const timeoutMs = Math.max(100, opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  let signal: AbortSignal
  let timer: ReturnType<typeof setTimeout> | undefined
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    signal = AbortSignal.timeout(timeoutMs)
  } else {
    const ac = new AbortController()
    signal = ac.signal
    timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs)
    timer.unref?.()
  }

  try {
    const res = await fetchFn(RELEASES_API_URL, {
      headers: {
        Accept: ACCEPT,
        'User-Agent': USER_AGENT,
      },
      signal,
    })
    if (!res || !res.ok) return fallback()

    const data: unknown = await res.json()
    const latest = pickLatestRelease(data)
    if (!latest) return fallback()

    const latestVersion = latest.version
    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0
    const dismissed = dismissedVer === latestVersion
    const info: UpdateInfo = {
      currentVersion,
      latestVersion,
      hasUpdate,
      dismissed,
      status: hasUpdate ? 'update_available' : 'up_to_date',
      releaseUrl: latest.releaseUrl,
      ...(latest.releaseNotes ? { releaseNotes: latest.releaseNotes } : {}),
      ...(latest.publishedAt ? { publishedAt: latest.publishedAt } : {}),
      checkedAt: Date.now(),
    }
    writeCached(hub.db, info)
    return info
  } catch {
    return fallback()
  } finally {
    if (timer) clearTimeout(timer)
  }
}
