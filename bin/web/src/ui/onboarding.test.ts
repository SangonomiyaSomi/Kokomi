// Guards the first-run onboarding flow after the "create vs migrate" chooser, avatar step and page header were removed:
// - Setup starts directly at look and runs look -> model -> 其它; the questions come from the backend (four only).
// - There is no page header/portrait in Setup: the step bar is the first thing at the top, close to the window edge.
// - The third step has no side note and calls her 心海 everywhere; 跟随系统 is the first language option.
// - No mode cards / import banner wiring remain in Onboarding.tsx or its styles; the old import wizard UI is deleted.
// - After hatch the same ~10.7s constellation splash plays and boot() enters the main UI automatically.
// - The backend migration capability itself stays: POST /api/onboarding/import is untouched.
// - Backend contract: exactly four questions (userName, relation, knowledge, sleep); pet and kid options are gone;
//   hatch ignores all deleted questions; the embedded avatar is byte-identical to web/public/art/kokomi/avatar.png.
// - When a production web bundle exists (web/dist/assets), the removed onboarding strings/CSS classes are absent there too.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { questions } from '../../../src/life/questions.ts'

const HERE = dirname(fileURLToPath(import.meta.url))          // bin/web/src/ui
const WEB = join(HERE, '..', '..')                             // bin/web
const DESKTOP = join(WEB, '..')                                // bin
const REPO = join(DESKTOP, '..', '..')                         // repo root
const read = (p: string) => readFileSync(p, 'utf8')

const REMOVED_UI_TEXT = [
  '全新认识一个她', '认识一个全新的她', '从其他软件迁移（如 DeepSeek Harness）', '从其它软件迁移', '仅需 2 题',
  '改用 2 题快速导入', '改用全新创建', '选择开始方式', '已经有旧软件（如 DeepSeek Harness）里的人设和记忆？',
  '从其他软件把她接过来', '只需 2 题带入原来的人设和记忆，模型会自动帮你整理。',
  '挑好外观和模型，回答几个小问题，创建一个全新的她',
  '直接粘贴旧人设和记忆，填入 API Key 即可把她原样接过来',
]
const REMOVED_CSS_CLASSES = ['mode-switch', 'mode-card', 'mode-emoji', 'mode-body', 'mode-title', 'mode-pill', 'mode-desc', 'import-banner', 'setup-top-split']
const REMOVED_HEADER_TEXT = ['先准备好她的样子', '多了解她一点', '只需要三步，之后都能在设置里改。', '三步就好，之后都能在设置里改。']
const REMOVED_ASK_TEXT = ['认识她', '回答几个问题，让她的性格慢慢清晰起来', '正在慢慢了解她', '快完成了', '后面的都随她']

test('Onboarding Setup runs look -> model -> 其它, starts at look, and has no mode chooser or avatar step', () => {
  const src = read(join(HERE, 'Onboarding.tsx'))
  assert.match(src, /type Step = 'look' \| 'model' \| 'ask'/, 'only three steps remain')
  assert.match(src, /const STEPS: Step\[\] = \['look', 'model', 'ask'\]/, 'step order is look → model → 其它')
  assert.equal(src.includes('四步'), false, 'no four-step wording remains')
  assert.match(src, /useState<Step>\('look'\)/, 'initial step is look')
  assert.doesNotMatch(src, /\bsetMode\b|\bimportStage\b|\bImportStage\b|\bImportFlow\b|\bhasKey\b|\bapplyBoot\b/, 'no mode/import state or wiring left in Onboarding.tsx')
  assert.doesNotMatch(src, /mode-switch|mode-card|mode-emoji|mode-pill|import-banner|setup-top-split/, 'no mode-card / import-banner markup or classes left')
  for (const text of REMOVED_UI_TEXT) assert.equal(src.includes(text), false, `removed onboarding text must not be referenced: ${text}`)
  // look step renders the appearance setup (theme + text size) and its Next button moves straight to the model step
  assert.match(src, /id="st-look"/)
  assert.match(src, /<ThemePicker \/>/)
  assert.match(src, /<SizePicker \/>/)
  assert.match(src, /onClick=\{\(\) => setStep\('model'\)\}/)
  // model step keeps the path back to look and forward to the questions; ask completes with hatch() directly
  assert.match(src, /<ModelSetup setup onBack=\{\(\) => setStep\('look'\)\} onDone=\{\(\) => setStep\('ask'\)\} \/>/)
  assert.match(src, /onDone=\{\(\) => void hatch\(\)\}/, 'ask step finishes with hatch(), not by moving to an avatar step')
  // The third step is called 其它 and the Setup page header/portrait is gone: the step bar is the first child.
  assert.match(src, /ask: t\('其它'\)/, 'third step is named 其它')
  const setupSrc = src.slice(src.indexOf('export function Setup'), src.indexOf('export type Answers'))
  assert.ok(setupSrc.length > 100)
  for (const text of [...REMOVED_HEADER_TEXT, ...REMOVED_ASK_TEXT]) assert.equal(setupSrc.includes(text), false, `removed first-run copy must not remain: ${text}`)
  assert.equal(setupSrc.includes('setup-top'), false, 'Setup no longer renders a page header')
  assert.equal(setupSrc.includes('data-avatar="default-kokomi"'), false, 'Setup no longer renders the header portrait')
  assert.equal(setupSrc.includes('<img'), false, 'Setup no longer renders any image')
  assert.equal(setupSrc.includes('<header'), false, 'Setup no longer renders a header element')
  assert.ok(setupSrc.indexOf('<ol className="steps-bar"') < setupSrc.indexOf('className="setup-card"'), 'the step bar comes before the cards')
  // KeyStep (already hatched but no key) keeps its own header/portrait; only Setup lost it.
  assert.match(src.slice(0, src.indexOf('type Step =')), /<header className="setup-top">[\s\S]*?data-avatar="default-kokomi"/)
  // avatar step, chooser/old egg hatching and the removed generic question widgets are gone
  for (const gone of ["setStep('avatar')", "step === 'avatar'", 'AvatarChooser', 'applyAvatar', 'AvatarChoice', 'function Hatching', '<Hatching', 'function Egg', '<Egg', '下一步：选头像', '先用默认的', '她长什么样', '去跟她说话', 'custom-species', 'tile-grid', 'slider-q', 'chip-choice']) {
    assert.equal(src.includes(gone), false, `removed onboarding UI must not remain: ${gone}`)
  }
  // after hatch the ~10.7s constellation splash plays and boot() enters the main UI automatically
  assert.match(src, /const \[finishing, setFinishing\] = useState\(false\)/)
  assert.match(src, /await api\.hatch\(cleanAnswers\(answers\)\)/)
  assert.match(src, /setFinishing\(true\)/)
  assert.match(src, /if \(finishing\) return <ConstellationSplash \/>/)
  assert.match(src, /SPLASH_TOTAL_MS \+ SPLASH_UNMOUNT_GRACE_MS/)
  assert.match(src, /void boot\(\)/)
  // all hooks run before any early return: the questions effect and the finishing timer cannot be skipped by React
  const loadQsHook = src.indexOf('useEffect(loadQs')
  const finishingHook = src.indexOf('if (!finishing) return')
  const earlyReturn = src.indexOf('if (finishing) return <ConstellationSplash />')
  assert.ok(loadQsHook > 0 && finishingHook > 0 && earlyReturn > 0 && loadQsHook < earlyReturn && finishingHook < earlyReturn, 'all hooks are declared before the early ConstellationSplash return')
})

test('third step has no side note and calls her 心海 in every visible string', () => {
  const src = read(join(HERE, 'Onboarding.tsx'))
  for (const gone of ['egg-side', 'egg-note', '<aside', '回答几个问题，让她的性格慢慢清晰起来', '正在慢慢了解她', '快完成了']) {
    assert.equal(src.includes(gone), false, `third-step side note must be removed: ${gone}`)
  }
  assert.equal(src.includes('后面的都随她'), false, 'the skip button no longer uses 她')
  assert.equal(src.includes('后面的都随心海'), true, 'the skip button now says 心海')
  const askSrc = src.slice(src.indexOf('export function Questions'))
  assert.equal(askSrc.includes('她'), false, `third-step component still mentions 她:\n${askSrc.split('\n').filter((l) => l.includes('她')).join('\n')}`)
  const qs = questions('zh-CN')
  assert.deepEqual(qs.map((q) => q.id), ['userName', 'relation', 'knowledge', 'sleep'])
  const visible: string[] = []
  for (const q of qs) {
    visible.push(q.title, ...(q.hint ? [q.hint] : []), ...(q.placeholder ? [q.placeholder] : []))
    for (const o of q.options ?? []) visible.push(o.label, ...(o.desc ? [o.desc] : []))
  }
  assert.deepEqual(visible.filter((s) => s.includes('她')), [], 'third-step questions still contain 她')
  assert.equal(qs[0].title, '心海该怎么叫你？')
  assert.equal(qs[0].hint, '不填的话心海就直接叫你「你」')
  assert.equal(qs[2].title, '心海懂多少东西？')
  assert.equal(qs[2].hint, '以后在设置里也能改。让心海干活的时候，不懂的心海会去查')
  assert.equal(qs[2].options?.find((o) => o.value === 'ai')?.desc, '模型懂多少心海就懂多少，说话还是心海自己')
  assert.equal(qs[3].title, '心海的作息')
})

test('language options put 跟随系统 first and keep the rest in order', () => {
  const src = read(join(HERE, 'Look.tsx'))
  const picker = src.slice(src.indexOf('export function LangPicker'), src.indexOf('export function LangHeading'))
  const system = picker.indexOf("t('跟随系统（{name}）'")
  const list = picker.indexOf('LANGS.map(')
  assert.ok(system > 0 && list > 0, 'system option and language list are both in LangPicker')
  assert.ok(system < list, '跟随系统 is rendered before the other language buttons')
  assert.equal((picker.match(/pick\('system'\)/g) ?? []).length, 1, 'the system option appears exactly once')
})

test('Setup styles move the step bar to the top edge and drop the old side-note rules', () => {
  const css = read(join(WEB, 'src', 'styles.css'))
  const mobile = read(join(WEB, 'src', 'mobile', 'mobile.css'))
  assert.match(css, /\.setup \{[^}]*padding: 8px 0 0;/, 'Setup has only 8px top padding (below the desktop titlebar inset)')
  assert.match(css, /@media \(max-width: 899px\) \{[\s\S]*?\.setup \{ padding-top: 8px;/, 'phone layout also uses 8px')
  for (const gone of ['.egg-side', '.egg-note', '.onb.ask', '.egg .cracks', '.dots i']) {
    assert.equal(css.includes(gone), false, `old side-note style still in styles.css: ${gone}`)
    assert.equal(mobile.includes(gone), false, `old side-note style still in mobile.css: ${gone}`)
  }
  assert.match(css, /\.ask \{[^}]*justify-content: center;/, 'questions are centered now that the side column is gone')
})

test('onboarding.css keeps only the question-button rules; chooser and import-wizard styles are gone', () => {
  const css = read(join(HERE, 'onboarding.css'))
  for (const cls of REMOVED_CSS_CLASSES) assert.equal(css.includes('.' + cls), false, `removed CSS class .${cls}`)
  for (const cls of ['.import-flow', '.import-card', '.import-prompt', '.import-done', '.import-progress', '.import-meta', '.import-tag', '.import-orb']) {
    assert.equal(css.includes(cls), false, `dead import-wizard style still present: ${cls}`)
  }
  assert.equal(css.includes('.q-actions'), true)
})

test('i18n dictionaries no longer carry the removed chooser/import-header entries (all languages)', () => {
  const v050 = read(join(DESKTOP, 'src', 'i18n', 'areas', 'v050.ts'))
  const copy = read(join(DESKTOP, 'src', 'i18n', 'areas', 'kokomi-copy.ts'))
  const removedKeys = REMOVED_UI_TEXT.slice(0, 11)
  // 11 keys minus the one that lives in kokomi-copy.ts = 10 keys in v050.ts; every language entry used the exact `"key":` form.
  for (const key of REMOVED_UI_TEXT) {
    assert.equal(v050.includes('"' + key + '":'), false, `v050.ts still defines removed key: ${key}`)
    assert.equal(copy.includes('"' + key + '":'), false, `kokomi-copy.ts still defines removed key: ${key}`)
  }
  assert.equal(removedKeys.length, 11)
  assert.equal(v050.includes('"改用全新创建":'), false)
  const v070 = read(join(DESKTOP, 'src', 'i18n', 'areas', 'v070.ts'))
  for (const key of ['其它', '后面的都随心海']) assert.ok(v070.includes(`'${key}':`), `v070.ts defines ${key}`)
})

test('the dead import wizard UI is deleted; only the backend import API remains for old data', () => {
  assert.equal(existsSync(join(HERE, 'ImportFlow.tsx')), false, 'unreferenced ImportFlow.tsx must be gone')
  const src = read(join(HERE, 'Onboarding.tsx'))
  assert.equal(src.includes('ImportFlow'), false)
  const server = read(join(DESKTOP, 'src', 'core', 'server.ts'))
  assert.match(server, /path === '\/api\/onboarding\/import'/)
  assert.match(server, /case 'POST \/api\/onboarding\/import'/)
})

test('backend first-run contract: four questions only, pet/kid removed, hatch keeps only their answers and embeds the original avatar', () => {
  const qs = read(join(DESKTOP, 'src', 'life', 'questions.ts'))
  for (const id of ['userName', 'relation', 'knowledge', 'sleep']) {
    assert.match(qs, new RegExp("\\bid: '" + id + "'"), `kept question ${id} is present`)
  }
  for (const id of ['species', 'name', 'personality', 'food', 'hobbies', 'extra']) {
    assert.equal(new RegExp("\\bid: '" + id + "'").test(qs), false, `deleted question ${id} must not be offered`)
  }
  assert.equal(/\bvalue:\s*'pet'\b/.test(qs), false, 'pet relationship option is removed')
  assert.equal(/\bvalue:\s*'kid'\b/.test(qs), false, 'kid knowledge option is removed')
  const life = read(join(DESKTOP, 'src', 'life', 'index.ts'))
  assert.match(life, /const kept = \{ userName: answers\?\.userName, relation: answers\?\.relation, knowledge: answers\?\.knowledge, sleep: answers\?\.sleep \}/, 'hatch passes only the four kept answers into buildSheet')
  assert.match(life, /avatar: KOKOMI_AVATAR_EMBEDDED/, 'new users get the embedded built-in official portrait')
  const emb = read(join(DESKTOP, 'src', 'core', 'embedded-avatar.ts'))
  const block = emb.match(/data:image\/png;base64,' \+ \[([\s\S]*?)\]\.join\(''\)/)
  assert.ok(block, 'embedded avatar is a PNG data URL (chunked base64 array)')
  const b64 = Array.from(block![1].matchAll(/'([A-Za-z0-9+/=]+)'/g)).map(m => m[1]).join('')
  const png = readFileSync(join(WEB, 'public', 'art', 'kokomi', 'avatar.png'))
  assert.equal(Buffer.from(b64, 'base64').equals(png), true, 'embedded avatar is byte-identical to web/public/art/kokomi/avatar.png')
  const id = read(join(DESKTOP, 'src', 'core', 'identity.ts'))
  assert.match(id, /if \(v === KOKOMI_AVATAR_LEGACY\) return KOKOMI_AVATAR_EMBEDDED/, 'legacy avatar.jpg path maps to the new official portrait')
})

test('production web bundle (when built) contains none of the removed onboarding texts or chooser CSS classes', () => {
  const assets = join(WEB, 'dist', 'assets')
  if (!existsSync(assets)) return // dist is a build output and not committed; checked after `npm run build -w web`
  const files = readdirSync(assets).filter((f) => /\.(js|css)$/.test(f)).map((f) => join(assets, f))
  assert.ok(files.length > 0, 'web/dist/assets has built js/css')
  for (const f of files) {
    const text = read(f)
    for (const needle of REMOVED_UI_TEXT) {
      // English/Japanese/Traditional translations live in the backend i18n dictionaries; the front-end bundle carries the zh-CN keys.
      assert.equal(text.includes(needle), false, `${f.split(/[\\/]/).pop()} still contains removed onboarding text: ${needle}`)
    }
    for (const cls of ['mode-switch', 'mode-card', 'mode-emoji', 'mode-body', 'mode-title', 'mode-pill', 'mode-desc', 'import-banner', 'setup-top-split']) {
      assert.equal(text.includes(cls), false, `${f.split(/[\\/]/).pop()} still contains removed CSS class: ${cls}`)
    }
  }
})
