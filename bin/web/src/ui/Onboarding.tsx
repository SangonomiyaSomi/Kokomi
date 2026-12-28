import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import type { OnboardingQuestion } from '../api.ts'
import { boot, errText, useStore } from '../store.ts'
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
const stepName = (s: Step) => ({ look: t('外观'), model: t('模型'), ask: t('其它') })[s]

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

/** Only the four current questions are kept; copy the answers so callers cannot mutate our state. */
export function cleanAnswers(answers: Answers): Answers {
  return { ...answers }
}

export function Questions({ qs, i, setI, answers, setAnswers, onBack, onDone, busy }: {
  qs: OnboardingQuestion[]; i: number; setI: (n: number) => void; answers: Answers; setAnswers: (f: (a: Answers) => Answers) => void
  onBack: () => void; onDone: () => void; busy?: boolean
}) {
  const q = qs[i]
  const last = i === qs.length - 1
  const val = answers[q.id]
  const setVal = (v: unknown) => setAnswers(a => ({ ...a, [q.id]: v }))
  const blocked = (val === undefined || val === '') && !q.optional
  const empty = val === undefined || val === '' || (Array.isArray(val) && !val.length)
  const next = () => { if (last) onDone(); else setI(i + 1) }
  return (
    <div className="ask">
      <form className="question" onSubmit={e => { e.preventDefault(); if (!blocked) next() }}>
        <p className="q-step">{t('第 {n} 题，共 {total} 题', { n: i + 1, total: qs.length })}</p>
        <h1 id="q-title">{q.title}</h1>
        {q.hint && <p className="q-hint">{q.hint}</p>}
        <QuestionInput q={q} value={val} onChange={setVal} />
        <div className="q-actions">
          <button type="button" className="btn" onClick={() => i > 0 ? setI(i - 1) : onBack()}>{i > 0 ? t('上一题') : t('上一步')}</button>
          <span className="grow" />
          {q.optional && empty && !last && <button type="button" className="btn ghost" onClick={next}>{t('跳过')}</button>}
          {!last && <button type="button" className="btn ghost" onClick={onDone}>{t('后面的都随心海')}</button>}
          <button type="submit" className="btn primary" disabled={blocked || (last && !!busy)}>{last ? t('完成创建') : t('下一题')}</button>
        </div>
      </form>
    </div>
  )
}

/** The first-run flow only asks text and single-choice questions. */
function QuestionInput({ q, value, onChange }: { q: OnboardingQuestion; value: unknown; onChange: (v: unknown) => void }) {
  if (q.type === 'text') {
    return <input className="q-text" aria-labelledby="q-title" value={(value as string) ?? ''} placeholder={q.placeholder} onChange={e => onChange(e.target.value)} autoFocus maxLength={200} />
  }
  if (q.type === 'single') {
    return (
      <div className={'choice-grid' + (q.options!.length === 2 ? ' two' : '')} role="radiogroup" aria-labelledby="q-title">
        {q.options!.map(o => (
          <label key={o.value} className={'choice' + (value === o.value ? ' on' : '')}>
            <input type="radio" name={q.id} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span className="choice-title">{o.label}</span>
            {o.desc && <span className="choice-desc">{o.desc}</span>}
          </label>
        ))}
      </div>
    )
  }
  return null
}
