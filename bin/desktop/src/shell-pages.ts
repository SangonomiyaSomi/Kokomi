// Her browser's own small shell pages (the status bar and the live view) are served from a tiny custom scheme
// instead of file://: packaged builds turn off Electron's file-protocol extra privileges, which keeps file:// from
// reading pages inside app.asar. Custom schemes are the Electron-recommended way and keep the security fuse on.
import { protocol } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const SHELL_SCHEME = 'openfish-shell'
const FILES = new Set(['bar.html', 'viewer.html', 'loading.html', 'login.html'])
// 壳页面（loading.html / bar.html / viewer.html）只能读取 out 下这些固定资源：全部是字面量白名单，
// 不做目录前缀放行、不拼接猜测、不允许 .. 或任意路径；不在表里的一律 404。
// 第五轮启动画面：只用星点/光束/原创水纹与统一字体。六个项目原创的抽象前导徽记 PNG（c01..c06 dark/lit 与
// watermark）与 splash 水纹均为原创几何图形，保留在表里与 out/assets 中供壳页白名单兼容；现行 loading.html
// 只引用 assets/splash/constellation-watermark.png，不引用 c01..c06 这些徽记。
const SHELL_ASSET_TYPES = new Map<string, string>([
  ['assets/icon.png', 'image/png'],                 // 原创抽象程序图标（错误提示卡片上的小徽标；窗口 / 托盘图标由 main.ts 直接读盘）
  ['assets/constellation/c01-dark.png', 'image/png'], // 原创抽象前导徽记（保留白名单兼容，现行启动页不使用）
  ['assets/constellation/c01-lit.png', 'image/png'],
  ['assets/constellation/c02-dark.png', 'image/png'],
  ['assets/constellation/c02-lit.png', 'image/png'],
  ['assets/constellation/c03-dark.png', 'image/png'],
  ['assets/constellation/c03-lit.png', 'image/png'],
  ['assets/constellation/c04-dark.png', 'image/png'],
  ['assets/constellation/c04-lit.png', 'image/png'],
  ['assets/constellation/c05-dark.png', 'image/png'],
  ['assets/constellation/c05-lit.png', 'image/png'],
  ['assets/constellation/c06-dark.png', 'image/png'],
  ['assets/constellation/c06-lit.png', 'image/png'],
  ['assets/constellation/watermark.png', 'image/png'], // 原创 512×512 水纹/月牙线稿（保留白名单兼容，现行启动页不引用）
  ['assets/splash/constellation-watermark.png', 'image/png'], // 现行启动页原创水纹底图：透明底淡色线稿（无 UI/文字）
  ['assets/fonts/gi-zh-cn.ttf', 'font/ttf'], // 统一字体（壳页面 loading.html / bar.html / viewer.html 的 @font-face 都读它）
])
protocol.registerSchemesAsPrivileged([{ scheme: SHELL_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }])
let served = false

export function shellPageUrl(file: string, query?: Record<string, string | undefined>): string {
  const u = new URL(`${SHELL_SCHEME}://shell/${file}`)
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) u.searchParams.set(k, v)
    }
  }
  return u.toString()
}

/** outDir 是构建输出目录 desktop/out：页面在 out/*.html，白名单资源在 out/assets/**（与打包后的 app.asar/out 布局一致）。 */
export function serveShellPages(outDir: string): void {
  if (served) return
  served = true
  protocol.handle(SHELL_SCHEME, async (request) => {
    const url = new URL(request.url)
    const file = decodeURIComponent(url.pathname).replace(/^\/+/, '')
    const assetType = SHELL_ASSET_TYPES.get(file)
    if (url.host !== 'shell' || (!FILES.has(file) && !assetType)) return new Response('Not found', { status: 404 })
    try {
      const body = await readFile(join(outDir, file))
      return new Response(body, { headers: { 'content-type': assetType ?? 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}
