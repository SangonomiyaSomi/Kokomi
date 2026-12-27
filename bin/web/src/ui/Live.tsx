import { useEffect, useState } from 'react'
import type { PetStatus } from '../api.ts'
import { refreshToday, set, setLiveOpen, useStore } from '../store.ts'
import { ActivityCard } from './Activity.tsx'
import { Icon } from '../icons.tsx'
import { ago, hm, petName } from '../util.ts'
import { Avatar } from './Avatar.tsx'
import { t } from '../i18n.ts'
import './about.css'

/** Ticks every `ms` so relative times ("5 分钟前") stay fresh. */
function useClock(ms = 60_000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const tm = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(tm) }, [ms])
  return now
}

/** 「心海现在：在看书」, for screen readers and the group's windows. */
export function statusLine(name: string, status: PetStatus | null) {
  if (status?.asleep) return t('{name}现在在睡觉', { name })
  if (status?.text) return t('{name}现在：{what}', { name, what: status.text })
  return t('{name}此刻很安静', { name })
}

/**
 * The right-hand column: an "About Kokomi" card instead of a pet room.
 * A calm portrait (tap to change her avatar), her name, mood and tagline, what she is doing right now,
 * any tool work running for you, and her small everyday moments from today.
 */
export function Live({ side }: { side: boolean }) {
  const petId = useStore(s => s.petId)
  const status = useStore(s => s.status ?? s.pets.find(p => p.id === s.petId)?.status ?? null)
  const profile = useStore(s => s.profile)
  const today = useStore(s => s.today)
  const tools = useStore(s => s.tools)
  const activity = useStore(s => s.activity)
  const now = useClock(30_000)
  const name = petName(profile)
  const mood = status?.mood?.replace(/^心情/, '') ?? ''

  useEffect(() => { void refreshToday(petId) }, [petId])
  const recent = tools.filter(x => x.state === 'running' || (x.endedAt && now - x.endedAt < 10 * 60_000)).slice(-4).reverse()

  return (
    <section className={'live about' + (side ? ' side' : ' full')} aria-label={t('关于{name}', { name })}>
      <div className="live-inner">
        <div className="live-head">
          <h2>{t('关于{name}', { name })}</h2>
          {side && (
            <button type="button" className="icon-btn" onClick={() => setLiveOpen(false)} title={t('收起这一栏')} aria-label={t('收起这一栏')}>
              <Icon name="panel" size={20} />
            </button>
          )}
        </div>

        {activity && <ActivityCard a={activity} />}

        <div className="companion-card about-card">
          <button
            type="button"
            className="avatar-btn companion-avatar"
            onClick={() => set({ avatarPicker: true })}
            title={t('换头像')}
            aria-label={t('给{name}换头像', { name })}
          >
            <Avatar profile={profile} size={64} />
          </button>
          <div className="companion-info">
            <div className="companion-name-row">
              <strong className="companion-name">{name}</strong>
              {status && (status.moodEmoji || status.mood) && (
                <span className="companion-mood">
                  {status.moodEmoji && <span aria-hidden="true">{status.moodEmoji}</span>}
                  {status.mood && <span>{mood}</span>}
                </span>
              )}
            </div>
            {profile?.tagline && <p className="companion-tagline">{profile.tagline}</p>}
          </div>
        </div>

        <section className="about-now" aria-live="polite" aria-label={t('此刻')}>
          <p className="about-eyebrow"><span className="live-dot" aria-hidden="true" />{t('此刻')}</p>
          {status ? (
            <>
              <p className="now-text">{status.asleep ? t('{name}睡着了', { name }) : status.text || t('{name}正安静地待着', { name })}</p>
              <p className="now-sub">
                {status.asleep && status.until ? t('大概 {time} 醒来', { time: hm(status.until) }) : t('从 {time} 开始', { time: hm(status.since) })}
              </p>
            </>
          ) : <p className="now-sub">{t('还不知道她在做什么，请稍等片刻')}</p>}
        </section>

        {recent.length > 0 && (
          <div className="live-block">
            <h3>{t('正在做的事')}</h3>
            <ul className="work">
              {recent.map(r => (
                <li key={r.id} className={r.state}>
                  {r.state === 'running' ? <span className="spinner" aria-hidden="true" /> : <Icon name={r.state === 'denied' || r.state === 'error' ? 'alert' : 'check'} size={16} />}
                  <span>{r.label}</span>
                  <span className="when">{r.state === 'running' ? t('进行中') : ago(r.endedAt!, now)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="live-block about-today">
          <h3>{t('今天的小日常')}</h3>
          {today.length === 0 ? <p className="muted">{t('今天还没发生什么事。')}</p> : (
            <ol className="day">
              {[...today].reverse().slice(0, side ? 8 : 40).map((e, i) => (
                <li key={e.ts + '-' + i} className={i === 0 ? 'latest' : ''}>
                  <time>{hm(e.ts)}</time><span>{e.text}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  )
}
