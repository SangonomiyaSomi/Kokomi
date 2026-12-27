import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import type { OnboardingQuestion } from '../api.ts'
import { boot, errText, useStore } from '../store.ts'
import { Icon } from '../icons.tsx'
import { ModelSetup } from './ModelSetup.tsx'
import { LangHeading, LangPicker, SizePicker, ThemePicker } from './Look.tsx'
import { t, useLang } from '../i18n.ts'
import { ConstellationSplash } from './ConstellationSplash.tsx'
import { SPLASH_TOTAL_MS, SPLASH_UNMOUNT_GRACE_MS } from './constellationTimeline.ts'
import './onboarding.css'
import './r4.css'

/** Hatched already, but the key is gone (or was never set): only the model block. */
export function KeyStep() {
  const config = useStore(s => s.config)
  return (
    <main className="onb">
      <div className="setup">
        <header className="setup-top">
          <img src="/art/kokomi/avatar.png" alt="" data-avatar="default-kokomi" />
          <div><h1>{t('先为她配置模型')}</h1><p>{t('心海需要一个 AI 模型才能思考和回应。选一家服务商，填上你的 API Key 就行。')}</p></div>
        </header>
        <section className="setup-card">{config ? <ModelSetup setup onDone={() => void boot()} /> : <div className="state"><span className="spinner" /></div>}</section>
      </div>
    </main>
  )
}

type Step = 'look' | 'model' | 'ask'
const STEPS: Step[] = ['look', 'model', 'ask']
const stepName = (s: Step) => ({ look: t('外观'), model: t('模型'), ask: t('认识她') })[s]

/** First run: look, model, four questions; then the constellation splash plays automatically and enters the main UI. */
export function Setup() {
  const config = useStore(s => s.config)
  const [step, setStep] = useState<Step>('look')
  const [answers, setAnswers] = useState<Answers>({})
  const [qs, setQs] = useState<OnboardingQuestion[] | null>(null)
  const [qi, setQi] = useState(0)
  const [hatching, setHatching] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [err, setErr] = useState('')
  const at = STEPS.indexOf(step)

  const lang = useLang()
  const loadQs = () => {
    let stale = false
    setErr('')
    api.questions().then(list => {
      if (stale) return
      setQs(list)
      setAnswers(a => ({ ...Object.fromEntries(list.filter(q => q.default !== undefined && q.type !== 'slider').map(q => [q.id, q.default])), ...a }))
    }).catch(e => { if (!stale) setErr(errText(e)) })
    return () => { stale = true }
  }
  // again whenever the language changes (picked on the first screen): the questions follow it, the answers stay
  useEffect(loadQs, [lang])
  // 所有 hooks 都在任何提前 return 之前运行；星轨播完后自动 boot() 进入主界面（无需点击）。
  useEffect(() => {
    if (!finishing) return
    const timer = window.setTimeout(() => { void boot() }, SPLASH_TOTAL_MS + SPLASH_UNMOUNT_GRACE_MS)
    return () => window.clearTimeout(timer)
  }, [finishing])

  const hatch = async () => {
    if (hatching || finishing) return
    setHatching(true); setErr('')
    try {
      await api.hatch(cleanAnswers(answers))
      setFinishing(true)
    } catch (e) { setErr(errText(e)); setHatching(false) }
  }

  // 引导完成后播放与程序启动相同的约 10.7 秒命之座星轨，结束后自动进入主界面。
  if (finishing) return <ConstellationSplash />

  return (
    <main className="onb">
      <div className="setup">
        {/* 每一步的页头都使用默认头像：官方图「心海证件照 透明底.png」的静态副本 /art/kokomi/avatar.png。 */}
        <header className="setup-top">
          <img src="/art/kokomi/avatar.png" alt="" data-avatar="default-kokomi" />
          <div><h1>{step === 'ask' ? t('多了解她一点') : t('先准备好她的样子')}</h1><p>{step === 'look' ? t('只需要三步，之后都能在设置里改。') : t('三步就好，之后都能在设置里改。')}</p></div>
        </header>
        <ol className="steps-bar" aria-label={t('第 {n} 步，一共 {total} 步', { n: at + 1, total: STEPS.length })}>
          {STEPS.map((id, k) => <li key={id} className={k < at ? 'done' : k === at ? 'cur' : ''} aria-current={k === at ? 'step' : undefined}><span>{stepName(id)}</span></li>)}
        </ol>

        {step === 'look' && (
          <section className="setup-card" aria-labelledby="st-look">
            <div className="setup-sub" style={{ marginTop: 0, marginBottom: 22 }}><LangHeading id="onb-lang" /><LangPicker id="onb-lang" /></div>
            <h2 id="st-look">{t('挑一个看着舒服的样子')}</h2>
            <p className="set-desc">{t('颜色和字的大小只记在这台设备上，手机和电脑可以不一样。')}</p>
            <ThemePicker />
            <div className="setup-sub"><h3>{t('字的大小')}</h3><SizePicker /></div>
          </section>
        )}
        {step === 'model' && (
          <section className="setup-card" aria-labelledby="st-model">
            <h2 id="st-model">{t('为她配置模型')}</h2>
            <p className="set-desc">{t('心海要用一个 AI 模型来思考和回应。选一家服务商，填上 API Key 就行；不知道选哪个，就用 DeepSeek。')}</p>
            {config ? <ModelSetup setup onBack={() => setStep('look')} onDone={() => setStep('ask')} /> : <div className="state"><span className="spinner" /></div>}
          </section>
        )}
        {step === 'ask' && (
          <>
            {qs ? (
              <Questions qs={qs} i={qi} setI={setQi} answers={answers} setAnswers={setAnswers} onBack={() => setStep('model')} onDone={() => void hatch()} busy={hatching} />
            ) : err ? <div className="state error" role="alert"><p>{err}</p><button className="btn" type="button" onClick={loadQs}>{t('再试一次')}</button></div>
              : <div className="state" role="status"><span className="spinner" />{t('准备中…')}</div>}
          </>
        )}

        {step === 'look' && (
          <div className="setup-actions">
            <span className="grow" />
            <button type="button" className="btn primary" onClick={() => setStep('model')}>{t('下一步')}</button>
          </div>
        )}
      </div>
    </main>
  )
}

export type Answers = Record<string, unknown>

/** The text of a 「自己写」 choice lives in `<id>Custom`; it only goes out when that choice is still the picked one. */
export function cleanAnswers(answers: Answers): Answers {
  const a = { ...answers }
  for (const k of Object.keys(a)) {
    const m = k.match(/^(.+)Custom$/)
    if (m && a[m[1]] !== 'custom') delete a[k]
    else if (m) a[k] = String(a[k] ?? '').trim()
  }
  return a
}
const hasCustom = (q: OnboardingQuestion) => q.type === 'single' && !!q.options?.some(o => o.value === 'custom')
/** A long single choice with pictures (her favourite food): a grid of tiles, 「自己写」 as a wide tile under them. */
const tiles = (q: OnboardingQuestion) => q.type === 'single' && (q.options?.length ?? 0) > 6 && !!q.options?.some(o => o.emoji)

export function Questions({ qs, i, setI, answers, setAnswers, onBack, onDone, busy }: {
  qs: OnboardingQuestion[]; i: number; setI: (n: number) => void; answers: Answers; setAnswers: (f: (a: Answers) => Answers) => void
  onBack: () => void; onDone: () => void; busy?: boolean
}) {
  const q = qs[i]
  const last = i === qs.length - 1
  const val = answers[q.id]
  const setVal = (v: unknown) => setAnswers(a => ({ ...a, [q.id]: v }))
  const customKey = q.id + 'Custom'
  const customMissing = hasCustom(q) && val === 'custom' && !String(answers[customKey] ?? '').trim()
  const blocked = customMissing || (val === undefined || val === '') && !q.optional
  const empty = val === undefined || val === '' || (Array.isArray(val) && !val.length)
  const next = () => { if (last) onDone(); else setI(i + 1) }
  return (
    <div className="ask">
      <aside className="egg-side">
        <p className="egg-note" aria-live="polite">{i === 0 ? t('回答几个问题，让她的性格慢慢清晰起来') : i < qs.length / 2 ? t('正在慢慢了解她') : t('快完成了')}</p>
        <div className="dots" aria-hidden="true">
          {qs.map((_, k) => <i key={k} className={k < i ? 'done' : k === i ? 'cur' : ''} />)}
        </div>
      </aside>
      <form className="question" onSubmit={e => { e.preventDefault(); if (!blocked) next() }}>
        <p className="q-step">{t('第 {n} 题，共 {total} 题', { n: i + 1, total: qs.length })}</p>
        <h1 id="q-title">{q.title}</h1>
        {q.hint && <p className="q-hint">{q.hint}</p>}
        <QuestionInput q={q} value={val} onChange={setVal} answers={answers} qs={qs} />
        {hasCustom(q) && val === 'custom' && (
          <label className="field custom-species">
            <span className="field-label">{q.id === 'species' ? t('她是什么角色？') : q.id === 'food' ? t('她最喜欢吃的是') : t('写上你想的')}</span>
            <input className="q-text" value={(answers[customKey] as string) ?? ''} autoFocus maxLength={q.id === 'species' ? 40 : 20}
              placeholder={q.placeholder || (q.id === 'species' ? t('比如：傲娇猫娘、温柔学姐、毒舌女仆、二次元同桌') : q.id === 'food' ? t('比如：螺蛳粉、烤冷面') : '')}
              onChange={e => setAnswers(a => ({ ...a, [customKey]: e.target.value }))} />
          </label>
        )}
        <div className="q-actions">
          <button type="button" className="btn" onClick={() => i > 0 ? setI(i - 1) : onBack()}>{i > 0 ? t('上一题') : t('上一步')}</button>
          <span className="grow" />
          {q.optional && empty && !last && <button type="button" className="btn ghost" onClick={next}>{t('跳过')}</button>}
          {!last && <button type="button" className="btn ghost" onClick={onDone}>{t('后面的都随她')}</button>}
          <button type="submit" className="btn primary" disabled={blocked || (last && !!busy)}>{last ? t('完成创建') : t('下一题')}</button>
        </div>
      </form>
    </div>
  )
}

type Opt = NonNullable<OnboardingQuestion['options']>[number]
/** An option some other answer rules out (options carry `excludes: {questionId: [values]}`, either side): the short reason, or ''. */
function ruledOut(q: OnboardingQuestion, o: Opt, answers: Answers, qs: OnboardingQuestion[]): string {
  for (const other of qs) {
    if (other.id === q.id) continue
    const ans = answers[other.id]
    const picked = other.options?.find(x => x.value === ans)
    if (!picked) continue
    if (o.excludes?.[other.id]?.includes(String(ans)) || picked.excludes?.[q.id]?.includes(o.value))
      return t('你已经选了「{label}」，这两个不能一起选', { label: picked.label })
  }
  return ''
}

function QuestionInput({ q, value, onChange, answers, qs }: { q: OnboardingQuestion; value: unknown; onChange: (v: unknown) => void; answers: Answers; qs: OnboardingQuestion[] }) {
  switch (q.type) {
    case 'text':
      return <input className="q-text" aria-labelledby="q-title" value={(value as string) ?? ''} placeholder={q.placeholder} onChange={e => onChange(e.target.value)} autoFocus maxLength={200} />
    case 'time':
      return <input className="q-text" type="time" aria-labelledby="q-title" value={(value as string) ?? ''} onChange={e => onChange(e.target.value)} />
    case 'single':
      if (tiles(q)) {
        const custom = q.options!.filter(o => o.value === 'custom'), rest = q.options!.filter(o => o.value !== 'custom')
        const tile = (o: Opt, wide?: boolean) => (
          <label key={o.value} className={'tile' + (wide ? ' wide' : '') + (value === o.value ? ' on' : '')}>
            <input type="radio" name={q.id} checked={value === o.value} onChange={() => onChange(o.value)}
              onClick={() => { if (value === o.value && q.optional) onChange('') }} />
            <span className="tile-emoji" aria-hidden="true">{o.emoji || (o.value === 'custom' ? '✏️' : '·')}</span>
            <span className="tile-label">{o.label}</span>
          </label>
        )
        return (
          <div className="tile-grid" role="radiogroup" aria-labelledby="q-title">
            {rest.map(o => tile(o))}
            {custom.map(o => tile(o, true))}
          </div>
        )
      }
      return (
        // two choices (the species question) share the row instead of leaving an empty column next to them
        <div className={'choice-grid' + (q.options!.length === 2 ? ' two' : '')} role="radiogroup" aria-labelledby="q-title">
          {q.options!.map(o => {
            const no = ruledOut(q, o, answers, qs)
            return (
              <label key={o.value} className={'choice' + (value === o.value ? ' on' : '') + (no ? ' off' : '')}>
                <input type="radio" name={q.id} checked={value === o.value} disabled={!!no} onChange={() => onChange(o.value)} />
                <span className="choice-title">{o.label}</span>
                {(no || o.desc) && <span className="choice-desc">{no || o.desc}</span>}
              </label>
            )
          })}
        </div>
      )
    case 'multi': {
      const arr = Array.isArray(value) ? value as string[] : []
      return (
        <div className="chips" role="group" aria-labelledby="q-title">
          {q.options!.map(o => {
            const on = arr.includes(o.value)
            return (
              <label key={o.value} className={'chip-choice' + (on ? ' on' : '')}>
                <input type="checkbox" checked={on} onChange={() => onChange(on ? arr.filter(x => x !== o.value) : [...arr, o.value])} />
                {on && <Icon name="check" size={20} />}{o.label}
              </label>
            )
          })}
        </div>
      )
    }
    case 'slider': {
      const min = q.min ?? 0, max = q.max ?? 100
      if (q.options?.length) {
        const obj = (value && typeof value === 'object' ? value : {}) as Record<string, number>
        return (
          <div className="sliders">
            {q.options.map(o => {
              const ends = o.desc?.split('↔').map(s => s.trim()) ?? q.labels ?? []
              const v = obj[o.value] ?? Math.round((min + max) / 2)
              return (
                <div key={o.value} className="slider-q">
                  <span className="slider-name" id={'sl-' + o.value}>{o.label}</span>
                  <div className="slider-row">
                    <span>{ends[0]}</span>
                    <input type="range" min={min} max={max} value={v} aria-labelledby={'sl-' + o.value}
                      aria-valuetext={`${o.label} ${v}`} onChange={e => onChange({ ...obj, [o.value]: Number(e.target.value) })} />
                    <span>{ends[1]}</span>
                  </div>
                </div>
              )
            })}
          </div>
        )
      }
      const v = typeof value === 'number' ? value : Math.round((min + max) / 2)
      return (
        <div className="slider-row">
          <span>{q.labels?.[0]}</span>
          <input type="range" min={min} max={max} value={v} aria-labelledby="q-title" onChange={e => onChange(Number(e.target.value))} />
          <span>{q.labels?.[1]}</span>
        </div>
      )
    }
  }
}
