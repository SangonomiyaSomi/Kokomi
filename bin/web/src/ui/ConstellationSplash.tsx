import { useMemo } from 'react'
import { t, tk } from '../i18n.ts'
import { SPLASH_TOTAL_MS } from './constellationTimeline.ts'
import splashR8Html from './splash-r8.html?raw'
import './constellation-splash.css'

export * from './constellationTimeline.ts'

/** 底部极简状态文案（与 r8 星轨渲染页一致：两个省略号字符）。 */
export const SPLASH_CAPTION = tk('心海，正在醒来……')

/**
 * 星轨变体：
 *   play    —— 普通启动 / 首次引导完成：深蓝夜空 + 星空点 + r8 细水光丝 + 自带字幕，正向播放约 10.7s 后停在全亮；
 *   run     —— 安装引导器接受后正向播放（透明背景、无星空点/自带字幕，字幕由引导器外层显示）；
 *   idle    —— 安装引导器初始态：全灭静态（只有暗星与水纹，无动画）；
 *   lit     —— 卸载引导器初始态：全亮静态（六星全亮、五条主丝与流光固定在完成相位）；
 *   reverse —— 卸载反向动画：从全亮倒放回全灭约 10.7s（星点依次熄灭、光丝回退）。
 */
export type SplashVariant = 'play' | 'run' | 'idle' | 'lit' | 'reverse'

/**
 * 心海启动星轨（唯一实现：r8 细水光丝设计，与已验收的桌面壳 loading.html 画面一致）。
 *
 * 第五轮之前，普通启动（loading.html）与 React 版 <ConstellationSplash /> 是两套不同视觉：
 * 前者是 r8 细水丝 + 小星芒 + 淡雅水纹（正确画面），后者重写成 r7 大光晕 + 高亮水纹（普通实例显示成“图1”）。
 * v8 修复：把 loading.html 的 r8 星轨提取为 splash-r8.html，React 组件用同源 iframe + srcdoc 嵌入它；
 * 普通启动、Onboarding finishing、安装/卸载引导器共用这一份渲染，水纹/星芒/光丝/字体与字幕完全一致。
 * 外壳仍保留 .cs-splash 钩子（引导器通过 .guide-scene .cs-splash 透明化外层背景；外层透明后 iframe 的
 * guide 模式同样透明），并通过 variant 决定播放形态。
 */
export function ConstellationSplash({ caption = t(SPLASH_CAPTION), variant = 'play' }: { caption?: string; variant?: SplashVariant }) {
  const html = useMemo(() => splashR8Html
    .replace('"__KOKOMI_R8_VARIANT__"', JSON.stringify(variant))
    .replace('"__KOKOMI_R8_GUIDE__"', JSON.stringify(variant === 'play' ? '' : '1')), [variant])
  const running = variant === 'play' || variant === 'run' || variant === 'reverse'
  return (
    <div
      className={`cs-splash cs-splash-r8 cs-splash-${variant}`}
      role="status"
      aria-live="polite"
      aria-busy={running}
      aria-label={caption || undefined}
      data-splash-mode="react"
      data-splash-variant={variant}
      data-splash-total-ms={SPLASH_TOTAL_MS}
    >
      <iframe className="cs-r8-frame" title={caption || t('心海星轨')} srcDoc={html} aria-hidden="true" tabIndex={-1} scrolling="no" />
    </div>
  )
}
