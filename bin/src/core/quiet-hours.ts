// 「闲着的时候可以自己去刷」的免刷时段：按电脑本地时间与日期判断。
// 「法定工作日 / 法定节假日」使用 chinese-days（国务院公布的放假与调休安排，含调休上班日）；
// 库数据不支持的年份自动退回星期一到星期五判断。
import chineseDays from 'chinese-days'
import type { QuietHours, QuietHoursMode } from '../types.ts'

export const QUIET_MODES: readonly QuietHoursMode[] = ['daily', 'weekdays', 'workdays', 'holidays']
export const DEFAULT_QUIET_HOURS: QuietHours = { enabled: false, start: '12:00', end: '14:00', mode: 'daily' }
export const QUIET_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isQuietMode(v: unknown): v is QuietHoursMode {
  return typeof v === 'string' && (QUIET_MODES as readonly string[]).includes(v)
}

export function isQuietTime(v: unknown): v is string {
  return typeof v === 'string' && QUIET_TIME.test(v)
}

function toMinutes(v: string): number {
  const m = QUIET_TIME.exec(v)
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function isWeekday(d: Date): boolean {
  const w = d.getDay()
  return w >= 1 && w <= 5
}

/** 按 chinese-days 判断中国法定工作日（包含调休上班日）；数据不支持的年份退回周一至周五。 */
export function isCnWorkday(d: Date): boolean {
  try {
    return chineseDays.isWorkday(dayKey(d))
  } catch {
    return isWeekday(d)
  }
}

/** 某一天是否适用该模式：daily 每天；weekdays 周一至周五；workdays 法定工作日（含调休上班）；holidays 非工作日（法定节假日 + 周末，调休上班日除外）。 */
export function modeMatchesDay(mode: QuietHoursMode, d: Date): boolean {
  switch (mode) {
    case 'daily': return true
    case 'weekdays': return isWeekday(d)
    case 'workdays': return isCnWorkday(d)
    case 'holidays': return !isCnWorkday(d)
    default: return false
  }
}

/** 当前本地时间是否落在免刷时段内：已启用、当天符合模式、并且位于半开区间 [start, end)（支持跨午夜）。 */
export function isQuietHoursNow(q: QuietHours | null | undefined, at: Date = new Date()): boolean {
  if (!q || q.enabled !== true) return false
  if (!isQuietMode(q.mode) || !isQuietTime(q.start) || !isQuietTime(q.end)) return false
  if (!modeMatchesDay(q.mode, at)) return false
  const start = toMinutes(q.start)
  const end = toMinutes(q.end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return false
  const m = at.getHours() * 60 + at.getMinutes()
  return start < end ? m >= start && m < end : m >= start || m < end
}

/** 清洗已保存/外部传入的免刷时段：非法字段回退默认；开始与结束相同则禁用，避免变成全天不刷。 */
export function cleanQuietHours(raw: unknown, base: QuietHours = DEFAULT_QUIET_HOURS): QuietHours {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const enabled = typeof o.enabled === 'boolean' ? o.enabled : base.enabled
  const start = isQuietTime(o.start) ? o.start : base.start
  const end = isQuietTime(o.end) ? o.end : base.end
  const mode = isQuietMode(o.mode) ? o.mode : base.mode
  if (start === end) return { enabled: false, start, end, mode }
  return { enabled, start, end, mode }
}
