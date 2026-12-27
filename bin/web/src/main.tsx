import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { useStore } from './store.ts'
import { setLangPref, useLang } from './i18n.ts'
import { Crash } from './ui/Crash.tsx'
import './styles.css'
import './ui/kokomi-theme.css'
// 第五轮 · 全站统一字体：@font-face "Kokomi UI"（/fonts/gi-zh-cn.ttf）+ 根变量 + 全局强制覆盖规则。
// 必须从入口加载并排在最后；组件级 CSS（ui/*.css）即使构建后排在它后面，也会被 fonts.css 里的 !important 规则统一。
import './fonts.css'
import { installTtsReadyBridge } from './ui/voicePlayer.ts'

// 第五轮 · 桌面壳 TTS 延后就绪协议：主进程不再整页 reload；在页面已显示、本地 TTS 后来才就绪时
// 派发 window 的 CustomEvent('kokomi:tts-ready')。入口级只注册一次监听（独立于 React StrictMode/Chat 挂载），
// 收到后重新读取 /api/voice/settings 刷新 autoRead 与 ttsAvailable → 朗读按钮自动变为可用；
// 不调用 location.reload()，不重新触发/打断欢迎问候。HMR 或测试可通过返回的清理函数移除同一个处理器。
const disposeTtsReadyBridge = installTtsReadyBridge()
if (import.meta.hot) import.meta.hot.dispose(() => disposeTtsReadyBridge())

// The language is the shared config.ui.language; a change (here, on another device, or by her) renders everything again.
function Root() {
  useLang() // a new <App /> element on every switch: the whole tree renders again (nothing below is memo'd)
  const pref = useStore(s => s.config?.ui.language)
  useEffect(() => { if (pref) setLangPref(pref) }, [pref])
  return <App />
}

// a render error anywhere shows a card with a reload button, never an empty window
createRoot(document.getElementById('root')!).render(<Crash><Root /></Crash>)
