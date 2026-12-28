// Builds the shell into desktop/out and stages the web UI next to it:
//   out/main.cjs, out/*-preload.cjs, out/*.html                       Electron main side
//   out/server/server.mjs (+ boot.mjs)                               the whole TypeScript server, one file
//   web/dist                                                          copy of ../web/dist (server.ts finds it at ../../web/dist)
// Usage: node scripts/build.mjs [--no-web] [--demo]   rebuilds the web UI by default (--web kept as a no-op)
import { build } from 'esbuild'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const root = resolve(here, '..')
const out = join(here, 'out')
const args = new Set(process.argv.slice(2))

if (!args.has('--no-web') || !existsSync(join(root, 'web/dist/index.html'))) {
  console.log('构建网页界面……')
  execSync('npm run build -w web', { cwd: root, stdio: 'inherit' })
}

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'server'), { recursive: true })

const common = { bundle: true, platform: 'node', target: 'node24', sourcemap: 'linked', logLevel: 'warning', legalComments: 'none' }

// Electron side (CommonJS, electron stays external)
await build({
  ...common,
  entryPoints: { main: 'src/main.ts', preload: 'src/preload.ts', 'bar-preload': 'src/bar-preload.ts', 'viewer-preload': 'src/viewer-preload.ts', 'login-preload': 'src/login-preload.ts', ...(args.has('--demo') ? { 'driver-demo': 'scripts/driver-demo.ts' } : {}) },
  outdir: out, outExtension: { '.js': '.cjs' }, format: 'cjs', external: ['electron'], absWorkingDir: here,
})
for (const f of ['bar.html', 'viewer.html', 'loading.html', 'login.html']) cpSync(join(here, 'src', f), join(out, f))
cpSync(join(here, 'assets'), join(out, 'assets'), { recursive: true })
// KOKOMI-NOTICE.md 的唯一真源在 docs/history（桌面端与安装器迭代记录 + 许可说明）；打包前复制到 out，
// package.json 的 build.files 的 out/** 会自动把它包含为 app.asar 的 /out/KOKOMI-NOTICE.md（随包附带的许可与改动说明；应用运行不读取它）。
{
  const noticeSource = resolve(root, '..', 'docs', 'history', '2026-12-28-Kokomi桌面端与安装器迭代记录-v12.md')
  if (!existsSync(noticeSource)) throw new Error('缺少历史记录 docs/history/2026-12-28-Kokomi桌面端与安装器迭代记录-v12.md（将作为 app.asar 的 KOKOMI-NOTICE.md）')
  cpSync(noticeSource, join(out, 'KOKOMI-NOTICE.md'))
}

// 壳图标、启动页素材与统一字体：out/assets 里必须有这些文件（壳图标与启动页水纹均为项目原创抽象图形，
// 由 desktop/scripts/make-icons.py + make-original-art.ps1 生成，不读取 resources/pictures；
// 字体 gi-zh-cn.ttf 是随仓库公开的 resources/font 素材副本）。
// 壳页面 loading.html / bar.html / viewer.html 通过 shell-pages.ts 的固定白名单读 out/assets 下的图片与字体：
// 页面引用的每个资源都必须同时在白名单里、MIME 正确、并真的被复制到 out，否则运行时会 404 或裂图/字体失效。
// 白名单里的每一项也必须在 out 里存在。六个原创抽象前导徽记（c01..c06 dark/lit 与 watermark）仍保留在 out 与白名单中供壳页白名单兼容，新启动页不引用它们。
{
  const requiredShellAssets = [
    'assets/icon.ico', 'assets/icon.png', 'assets/icon.icns', 'assets/tray.png', 'assets/trayTemplate.png', 'assets/trayTemplate@2x.png',
    'assets/splash/constellation-watermark.png', 'assets/fonts/gi-zh-cn.ttf',
  ]
  for (const rel of requiredShellAssets) {
if (!existsSync(join(out, rel))) throw new Error(`桌面版构建缺少壳素材：out/${rel}（壳图标见 bin/desktop/scripts/make-icons.py；字体来自 bin/web/public/fonts 或根端 resources/font）`)
  }
  const shellPagesSource = readFileSync(join(here, 'src/shell-pages.ts'), 'utf8')
  const loadingHtml = readFileSync(join(out, 'loading.html'), 'utf8')
  const whitelist = new Set([...shellPagesSource.matchAll(/\['(assets\/[^']+)',\s*'image\/png'\]/g)].map((m) => m[1]))
  const referenced = new Set([...loadingHtml.matchAll(/src="(assets\/[^"?#]+)"/g)].map((m) => m[1]))
  if (referenced.size === 0) throw new Error('out/loading.html 没有引用任何 out/assets 图片：启动页素材校验失败')
  for (const rel of referenced) {
    if (!whitelist.has(rel)) throw new Error(`loading.html 引用了 ${rel}，但 src/shell-pages.ts 的图片白名单里没有它（运行时会被 404）`)
if (!existsSync(join(out, rel))) throw new Error(`loading.html 引用了 ${rel}，但 out 里没有这个文件（运行 bin/desktop/scripts/make-icons.py 生成启动页素材）`)
  }
  for (const rel of whitelist) {
    if (!existsSync(join(out, rel))) throw new Error(`src/shell-pages.ts 的白名单里有 ${rel}，但 out 里没有这个文件（启动页素材缺失）`)
  }
  // 第五轮：启动页只画星点、光束、连线与新水纹；不得再引用旧圆徽/旧水纹，也不得出现任何命之座名字。
  const legacySplash = /assets\/constellation\/c0[1-6]-(?:dark|lit)\.png|assets\/constellation\/watermark\.png|决水于溪|波起云海|海渚月舟|月摄百川|百川集海|珊瑚一心|潟湖之棘|疾水之尾|潮崖之跃|瀑沫之尾/
  if (legacySplash.test(loadingHtml)) throw new Error('out/loading.html 仍引用旧的命之座圆徽/旧水纹/命之座名字：新启动画面只能有星点、光束、连线与水纹底纹')
  // 统一字体：三个壳页面都通过 @font-face 读同一个字体文件；白名单必须登记为 font/ttf 且 out 中存在。
  const fontWhitelist = new Set([...shellPagesSource.matchAll(/\['(assets\/[^']+)',\s*'font\/ttf'\]/g)].map((m) => m[1]))
  const fontRefs = new Set()
  for (const page of ['loading.html', 'bar.html', 'viewer.html', 'login.html']) {
    const html = readFileSync(join(out, page), 'utf8')
    const found = [...html.matchAll(/@font-face\s*\{[^}]*url\(\s*["']?(assets\/[^"')?#]+\.ttf)["']?\s*\)[^}]*format\(\s*["']truetype["']\s*\)/g)]
    if (found.length === 0) throw new Error(`out/${page} 没有用 @font-face ... url("assets/fonts/gi-zh-cn.ttf") format("truetype") 声明统一字体`)
    for (const m of found) fontRefs.add(m[1])
  }
  for (const rel of fontRefs) {
    if (!fontWhitelist.has(rel)) throw new Error(`${[...fontRefs].length} 个壳页面引用了字体 ${rel}，但 src/shell-pages.ts 的白名单里没有登记为 font/ttf（运行时会 404）`)
    if (!existsSync(join(out, rel))) throw new Error(`壳页面引用了字体 ${rel}，但 out 里没有这个文件`)
    const bytes = statSync(join(out, rel)).size
    if (bytes < 1_000_000) throw new Error(`统一字体 out/${rel} 只有 ${bytes} 字节，疑似不完整`)
  }
  if (!fontWhitelist.has('assets/fonts/gi-zh-cn.ttf')) throw new Error('src/shell-pages.ts 的字体白名单必须包含 assets/fonts/gi-zh-cn.ttf → font/ttf')
  for (const rel of fontWhitelist) {
    if (!existsSync(join(out, rel))) throw new Error(`src/shell-pages.ts 的字体白名单里有 ${rel}，但 out 里没有这个文件`)
  }
  // 启动星轨时序（r8-waterthread-6，2026-12-27）：主进程 LOADING_TOTAL_MS 必须与 loading.html 的时钟常量/数据属性完全一致。
  // 约定：命之座点亮间隔 1900 ms（中心 0 → 内左 1900 → 顶部 3800 → 右中 5700 → 底部 7600 → 最左 9500）；
  // 每颗从开始点亮到完全点亮 500 ms（核心 0.3s 内满亮，整颗星辉 smootherstep 0.5s）；第 6 颗 9500 → 10000 ms 完整绽放；
  // 全亮后收束 700 ms；总时长 10700 ms 不变。水光丝首段 400→1900（1500 ms），后续每段 1900 ms。
  const mainSource = readFileSync(join(here, 'src/main.ts'), 'utf8')
  const mainTotalText = mainSource.match(/const LOADING_TOTAL_MS\s*=\s*([\d_]+)/)?.[1]
  const mainTotal = mainTotalText === undefined ? NaN : Number(mainTotalText.replaceAll('_', ''))
  const pageTotal = Number(loadingHtml.match(/data-splash-total-ms="(\d+)"/)?.[1])
  const scriptTotal = Number(loadingHtml.match(/var TOTAL\s*=\s*(\d+)\s*;/)?.[1])
  const firstStarMs = Number(loadingHtml.match(/data-splash-first-star-ms="(\d+)"/)?.[1])
  const litBeatMs = Number(loadingHtml.match(/data-splash-lit-beat-ms="(\d+)"/)?.[1])
  const sixthLitMs = Number(loadingHtml.match(/data-splash-sixth-lit-ms="(\d+)"/)?.[1])
  const raysLightMs = Number(loadingHtml.match(/data-splash-rays-light-ms="(\d+)"/)?.[1])
  const segmentMs = Number(loadingHtml.match(/data-splash-segment-ms="(\d+)"/)?.[1])
  const outroMs = Number(loadingHtml.match(/data-splash-outro-ms="(\d+)"/)?.[1])
  const allLitMs = Number(loadingHtml.match(/data-splash-all-lit-ms="(\d+)"/)?.[1])
  if (!Number.isFinite(mainTotal) || mainTotal <= 0) throw new Error('src/main.ts 找不到 LOADING_TOTAL_MS（启动动画总时长）')
  if (!(pageTotal === mainTotal && scriptTotal === mainTotal)) throw new Error(`启动动画时长不一致：main.ts LOADING_TOTAL_MS=${mainTotal}，loading.html data-splash-total-ms=${pageTotal}，脚本 TOTAL=${scriptTotal}`)
  const timingOk = firstStarMs === 400 && litBeatMs === 1900 && segmentMs === litBeatMs && sixthLitMs === 5 * litBeatMs && sixthLitMs === 9500 && raysLightMs === 500 && allLitMs === sixthLitMs + raysLightMs && allLitMs === 10000 && outroMs === mainTotal - allLitMs && outroMs === 700 && allLitMs + outroMs === mainTotal
  if (!timingOk) throw new Error(`启动动画时序不符合 r8-waterthread-6 约定：开场 ${firstStarMs}ms、命座间隔 ${litBeatMs}ms（第 6 个应在 9500ms 开始点亮）、每颗 ${raysLightMs}ms 完全点亮（10000ms 全亮）、收束 ${outroMs}ms、总时长 ${mainTotal}ms；data segment-ms=${segmentMs} all-lit-ms=${allLitMs} sixth-lit-ms=${sixthLitMs}`)
  const timingScriptNeed = [
    'var TOTAL = ' + mainTotal + ';',
    'var FIRST = ' + firstStarMs + ';',
    'var LIT_BEAT = ' + litBeatMs + ';',
    'var RAYS_LIGHT_MS = ' + raysLightMs + ';',
    'var LAST_LIT = 5 * LIT_BEAT;',
    'var ALL_LIT = LAST_LIT + RAYS_LIGHT_MS;',
    'var OUTRO = TOTAL - ALL_LIT;',
    'startMs: FIRST, endMs: LIT_AT[1]',
  ]
  for (const token of timingScriptNeed) if (!loadingHtml.includes(token)) throw new Error(`loading.html 脚本时钟常量与 r8-waterthread-6 数据属性不一致，缺少：${token}`)
  console.log(`壳素材与字体校验通过：${referenced.size} 张加载页图片 + ${fontRefs.size} 个壳字体都在白名单与 out/assets 里；星轨总时长 ${mainTotal} ms（开场 ${firstStarMs} + 命座间隔 ${litBeatMs}×5 → 第 6 个 ${sixthLitMs} ms 开始点亮，${raysLightMs} ms 绽放 → ${allLitMs} ms 六颗全亮 + 收束 ${outroMs} ms）三处一致`)
}

// src/main.ts loads ./activity/index.ts through a variable so plain Node can run without it.
// A bundler cannot follow that, so point it at the file when it exists.
const activityPlugin = {
  name: 'openfish-activity',
  setup(b) {
    b.onLoad({ filter: /[/\\]src[/\\]main\.ts$/ }, (a) => {
      let code = readFileSync(a.path, 'utf8')
      if (existsSync(join(root, 'src/activity/index.ts'))) {
        const before = code
        code = code.replace(/await import\(path\)/, "await import('./activity/index.ts')")
        if (code === before) throw new Error('src/main.ts: 找不到 await import(path)，电脑操作模块不会被打包，请更新 desktop/scripts/build.mjs')
      }
      return { contents: code, loader: 'ts' }
    })
  },
}
// src/channels/registry.ts imports each chat app (src/channels/<kind>/index.ts) by a computed URL, which a bundle cannot
// follow: in the app there were no chat apps at all ("没有这个聊天软件"). Give the bundler one plain import per folder.
const channelsPlugin = {
  name: 'openfish-channels',
  setup(b) {
    b.onLoad({ filter: /[/\\]src[/\\]channels[/\\]registry\.ts$/ }, (a) => {
      let code = readFileSync(a.path, 'utf8')
      const kinds = readdirSync(join(root, 'src/channels'), { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(root, 'src/channels', d.name, 'index.ts'))).map((d) => d.name)
      const table = `const BUNDLED_CHANNELS: Record<string, () => Promise<any>> = { ${kinds.map((k) => `${JSON.stringify(k)}: () => import('./${k}/index.ts')`).join(', ')} }\n`
      const before = code
      code = code.replace(/const path = new URL\(`\.\/\$\{kind\}\/index\.ts`, import\.meta\.url\)\.href/, "const path = `./${kind}/index.ts`")
        .replace(/await import\(path\)/, "await (BUNDLED_CHANNELS[kind] ?? (() => { throw Object.assign(new Error(`Cannot find ${kind}/index.ts`), { code: 'ERR_MODULE_NOT_FOUND' }) }))()")
      if (code.split('\n').length !== before.split('\n').length || !code.includes('BUNDLED_CHANNELS[kind]') || code.includes('import.meta.url).href')) throw new Error('src/channels/registry.ts 变了：聊天软件不会被打包，请更新 desktop/scripts/build.mjs 的 channelsPlugin')
      return { contents: table + code, loader: 'ts' }
    })
  },
}
// In the package the web pages are web/dist only (vite copies web/public into it): files the server reads from
// web/public (the stickers it sends to chat apps) are read from web/dist.
const webPublicPlugin = {
  name: 'openfish-web-public',
  setup(b) {
    b.onLoad({ filter: /[/\\]src[/\\].*\.ts$/ }, (a) => {
      const code = readFileSync(a.path, 'utf8')
      if (!code.includes("'../../web/public")) return undefined
      return { contents: code.replaceAll("'../../web/public", "'../../web/dist"), loader: 'ts' }
    })
  },
}
await build({
  ...common,
  entryPoints: [join(here, 'src/server-host.ts')],
  outfile: join(out, 'server/server.mjs'), format: 'esm', absWorkingDir: root, plugins: [activityPlugin, channelsPlugin, webPublicPlugin],
  external: ['electron'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
})
// server.mjs must not be the process entry: src/main.ts runs its CLI main() when it is.
writeFileSync(join(out, 'server/boot.mjs'), "await import('./server.mjs')\n")

// Files the server finds next to its own code (new URL('./x', import.meta.url)): in the bundle that is out/server/, so
// they have to be copied there. Without the built-in skills she has no help pages at all in the app (use_skill fails).
const besideServer = { 'src/skills/builtin': 'builtin' }
for (const [from, to] of Object.entries(besideServer)) cpSync(join(root, from), join(out, 'server', to), { recursive: true })
// The macOS helper for her using the real desktop (built by the activity module's script, cached by source date).
const helperSrc = join(root, 'src/computer/helper.swift')
if (process.platform === 'darwin' && existsSync(helperSrc)) {
  const cache = join(root, '..', 'release', '.helper')
  const bin = join(cache, 'openfish-screen')
  if (!existsSync(bin) || statSync(bin).mtimeMs < statSync(helperSrc).mtimeMs) {
    console.log('编译屏幕助手……')
    try {
      execSync(`bash "${join(root, 'src/computer/build-helper.sh')}" "${cache}"`, { stdio: 'inherit' })
    } catch {
      console.warn('屏幕助手编译失败：桌面版照样能用，只是她不能操作真正的桌面')
    }
  }
  if (existsSync(bin)) cpSync(bin, join(out, 'helper', 'openfish-screen'))
}

rmSync(join(here, 'web'), { recursive: true, force: true })
cpSync(join(root, 'web/dist'), join(here, 'web/dist'), { recursive: true })

// 第四轮起旧表情包/旧角色资源（art/stickers、art/hakimi、art/live 等）已被清理，不再要求；
// 这里只要求当前界面真正依赖的静态资源：入口页、默认头像（项目原创抽象头像，不是角色头像）、表情索引、原创程序图标（web 版）。
const requiredWebAssets = [
  'index.html',
  'art/kokomi/avatar.png',
  'art/memes/index.json',
  'art/app-icon/icon-192.png',
  'art/app-icon/icon-256.png',
  'art/app-icon/icon-512.png',
  'art/app-icon/icon-maskable-512.png',
  'art/app-icon/apple-touch-icon.png',
  'art/app-icon/favicon.png',
  'art/app-icon/favicon.ico',
  'fonts/gi-zh-cn.ttf',
]
for (const rel of requiredWebAssets) {
  if (!existsSync(join(here, 'web/dist', rel))) {
    throw new Error(`桌面版构建缺少必需的静态资源：web/dist/${rel}`)
  }
}

// (after web/dist is copied) Every file the bundle finds by its own position must be in the package: out/** or web/dist/** (asar root = desktop/).
const bundled = readFileSync(join(out, 'server/server.mjs'), 'utf8')
for (const m of bundled.matchAll(/new URL\((["'`])([^"'`]*)\1, import\.meta\.url\)/g)) {
  const rel = m[2]
  if (rel.includes('${')) throw new Error(`server.mjs 用算出来的路径找文件（${rel}），打包工具跟不过去：在 desktop/scripts/build.mjs 里给它一个插件`)
  const at = resolve(out, 'server', rel)
  const inPkg = relative(here, at).replace(/\\/g, '/')
  const packaged = inPkg === '' || inPkg === 'package.json' || /^out\//.test(inPkg) || /^web\/dist(\/|$)/.test(inPkg)
  if (inPkg !== '' && (!packaged || !existsSync(at))) throw new Error(`server.mjs 要找 ${inPkg}，但它不在安装包里：在 desktop/scripts/build.mjs 里放进去（besideServer）`)
}

console.log('桌面版构建好了：desktop/out')
