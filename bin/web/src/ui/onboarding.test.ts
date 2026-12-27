// Guards the first-run onboarding flow after the "create vs migrate" chooser and avatar step were removed:
// - Setup starts directly at the look step and runs look -> model -> ask; the questions come from the backend (four only).
// - No mode cards / import banner / ImportFlow wiring remain in Onboarding.tsx, its styles or the i18n dictionaries.
// - No avatar step / AvatarChooser / egg-hatching UI remains; the built-in official portrait (心海证件照 透明底.png) is embedded (data URL)
//   and new users automatically get it from hatch; the look step header shows that default portrait, not the app icon.
// - After hatch the same ~10.7s constellation splash plays and boot() enters the main UI automatically (no "去跟她说话").
// - The migration capability itself stays: ImportFlow.tsx and POST /api/onboarding/import are untouched.
// - Backend contract: exactly four questions (userName, relation, knowledge, sleep); pet and kid options are gone;
//   hatch ignores all deleted questions; the embedded avatar is byte-identical to web/public/art/kokomi/avatar.png (official portrait).
// - When a production web bundle exists (web/dist/assets), the removed onboarding strings/CSS classes are absent there too.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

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

test('Onboarding Setup runs look -> model -> ask, starts at look, and has no mode chooser or avatar step', () => {
  const src = read(join(HERE, 'Onboarding.tsx'))
  assert.match(src, /type Step = 'look' \| 'model' \| 'ask'/, 'only three steps remain')
  assert.match(src, /const STEPS: Step\[\] = \['look', 'model', 'ask'\]/, 'step order is look → model → ask')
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
  assert.equal(src.includes('先准备好她的样子'), true, 'look step headline text remains')
  // first-run look header shows the default portrait (official ID photo), not the app icon; the removed original avatar is gone
  assert.doesNotMatch(src, /src="\/art\/app-icon\/icon-256\.png"/, 'onboarding header no longer uses the app icon')
  assert.match(src, /<img src="\/art\/kokomi\/avatar\.png" alt="" data-avatar="default-kokomi" \/>/, 'onboarding header uses the default official portrait')
  assert.equal(existsSync(join(WEB, 'public', 'art', 'kokomi', 'avatar.jpg')), false, 'the old original abstract avatar.jpg is deleted')
  // the avatar step, the chooser that belonged to it and the egg-hatching UI are gone
  for (const gone of ["setStep('avatar')", "step === 'avatar'", 'AvatarChooser', 'applyAvatar', 'AvatarChoice', 'function Hatching', '<Hatching', 'function Egg', '<Egg', '下一步：选头像', '先用默认的', '她长什么样', '去跟她说话']) {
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

test('Onboarding styles drop only the chooser/import-banner rules; the ImportFlow wizard styles stay', () => {
  const css = read(join(HERE, 'onboarding.css'))
  for (const cls of REMOVED_CSS_CLASSES) assert.equal(css.includes('.' + cls), false, `removed CSS class .${cls}`)
  assert.equal(css.includes('.import-flow'), true, 'ImportFlow wizard styles remain for the retained migration capability')
  assert.equal(css.includes('.import-card'), true)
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
  // keys that are still used elsewhere are kept
  assert.equal(v050.includes('"改用全新创建":'), false)
  assert.equal(copy.includes('"先准备好她的样子":') || v050.includes('"先准备好她的样子":'), true, 'kept look-step headline translation stays')
})

test('migration capability is preserved outside the first-run UI: ImportFlow.tsx and the backend import route', () => {
  const flow = read(join(HERE, 'ImportFlow.tsx'))
  assert.match(flow, /export function ImportFlow\(/)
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
