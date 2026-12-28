import type { CoreHub } from '../core/hub.ts'
import {
  addMomentComment,
  deleteMoment,
  ensureMomentsTables,
  generateMoment,
  listMoments,
  llmHasKey,
  toggleLikeMoment,
} from './moments.ts'
import {
  dayBounds,
  deleteDiary,
  ensureDiaryTable,
  generateDiary,
  listDiaries,
  localDayKey,
} from './diary.ts'

export {
  listMoments,
  generateMoment,
  toggleLikeMoment,
  addMomentComment,
  deleteMoment,
  listDiaries,
  generateDiary,
  deleteDiary,
  localDayKey,
}

const TICK_MS = 30 * 60_000
const MOMENT_MIN_GAP_MS = 4 * 60 * 60_000
const MOMENT_MAX_PER_DAY = 2
const MOMENT_CHANCE = 0.35

/** 单角色：Kokomi 只有心海（默认主宠物 main）。 */
function heartPetId(hub: CoreHub): string {
  try { return hub.defaultPet() || 'main' } catch { return 'main' }
}

export function startSocialScheduler(hub: CoreHub): () => void {
  let stopped = false
  let running = false

  async function tick(): Promise<void> {
    if (stopped || running) return
    running = true
    try {
      const now = Date.now()
      const d = new Date(now)
      const h = d.getHours()
      const m = d.getMinutes()
      const today = localDayKey(now)
      const { start: dayStart, end: dayEnd } = dayBounds(today)

      // 1. Auto Moments: 09:00 - 23:00 local time, < 2 posts today for 心海, >= 4h since last moment, ~35% chance
      if (h >= 9 && h < 23) {
        try {
          ensureMomentsTables(hub.db)
          const mainId = heartPetId(hub)
          const todayCount = (
            hub.db
              .prepare('SELECT COUNT(*) AS n FROM social_moments WHERE pet_id = ? AND created_at >= ? AND created_at < ?')
              .get(mainId, dayStart, dayEnd) as { n: number }
          ).n
          const lastAt = (
            hub.db.prepare('SELECT MAX(created_at) AS t FROM social_moments WHERE pet_id = ?').get(mainId) as { t: number | null }
          ).t ?? 0

          if (todayCount < MOMENT_MAX_PER_DAY && now - lastAt >= MOMENT_MIN_GAP_MS && Math.random() < MOMENT_CHANCE) {
            // 单角色：只可能是心海，不再从多只宠物里随机选一只。
            const heart = (() => { try { return hub.pets.get(mainId) } catch { return null } })()
            if (heart && !stopped) {
              let ok = false
              try { ok = !!heart.life.profile() && llmHasKey(heart) } catch { ok = false }
              if (ok) await generateMoment(hub)
            }
          }
        } catch (e) {
          hub.log?.('social', '自动发朋友圈失败', String(e))
        }
      }

      // 2. Auto Bedtime Diary: after 21:30 local time, only for 心海 (单角色) with a key who chatted today
      if (!stopped && (h > 21 || (h === 21 && m >= 30))) {
        const mainId = heartPetId(hub)
        const app = (() => { try { return hub.pets.get(mainId) } catch { return null } })()
        if (app) {
          try {
            if (app.life.profile() && llmHasKey(app)) {
              ensureDiaryTable(app.db)
              const hasDiary = app.db.prepare('SELECT 1 FROM life_diary WHERE day = ?').get(today)
              let chattedToday = false
              if (!hasDiary) {
                try {
                  const hit = app.db
                    .prepare("SELECT 1 FROM bubbles WHERE role = 'user' AND ts >= ? AND ts < ? LIMIT 1")
                    .get(dayStart, dayEnd)
                  chattedToday = !!hit
                } catch {
                  chattedToday = false
                }
              }
              if (!hasDiary && chattedToday && !stopped) await generateDiary(app, { day: today })
            }
          } catch (e) {
            app.log('social', '睡前自动写日记失败', String(e))
          }
        }
      }
    } finally {
      running = false
    }
  }

  const timer = setInterval(() => {
    void tick()
  }, TICK_MS)
  timer.unref?.()

  return () => {
    stopped = true
    clearInterval(timer)
  }
}
