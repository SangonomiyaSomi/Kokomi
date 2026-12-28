import type { KnowledgeLevel, OnboardingQuestion } from '../types.ts'
import { getLang, tFor, tk, type Lang } from '../i18n/index.ts'
import './lang/index.ts'

export const TRAITS = [
  { key: 'stubborn', label: tk('嘴硬'), ends: [tk('有话直说'), tk('死不承认')] },
  { key: 'clingy', label: tk('粘人'), ends: [tk('独来独往'), tk('超级粘人')] },
  { key: 'lazy', label: tk('懒'), ends: [tk('勤快'), tk('能躺绝不坐')] },
  { key: 'chatty', label: tk('话多'), ends: [tk('惜字如金'), tk('话痨')] },
] as const

export type { KnowledgeLevel }
// 首次引导只保留“正常人 / AI 助手”两个档位；“傻子（小孩）”不再出现。
export const KNOWLEDGE: { value: KnowledgeLevel; label: string; emoji: string; desc: string; excludes?: Record<string, string[]> }[] = [
  { value: 'normal', label: tk('正常人（大学学历）'), emoji: '🎓', desc: tk('日常的事和自己那一行懂，别的只知道个大概') },
  { value: 'ai', label: tk('AI 助手（不设上限）'), emoji: '🧠', desc: tk('模型懂多少心海就懂多少，说话还是心海自己') },
]

/** 旧版本保存的 kid/低档同义值不再作为选项；读取时统一按 normal 兼容，AI 档保持。 */
export function knowledgeLevel(v: unknown): KnowledgeLevel {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  if (/^(ai|assistant|full|unlimited|none|expert|max)/.test(s)) return 'ai'
  return 'normal'
}

export const SLEEP = [
  { value: 'early', label: tk('早睡早起'), emoji: '🌅', desc: tk('22:30 睡，6:30 起'), sleep: 22 * 60 + 30, wake: 6 * 60 + 30 },
  { value: 'normal', label: tk('正常作息'), emoji: '🌙', desc: tk('0 点多睡，7 点半起'), sleep: 24 * 60 + 15, wake: 7 * 60 + 40 },
  { value: 'owl', label: tk('夜猫子'), emoji: '🦉', desc: tk('1 点半睡，9 点半起'), sleep: 25 * 60 + 30, wake: 9 * 60 + 30 },
  { value: 'sleepy', label: tk('睡不醒'), emoji: '😪', desc: tk('0 点半睡，10 点半才起，还要睡午觉'), sleep: 24 * 60 + 30, wake: 10 * 60 + 30 },
]

export const RELATIONS: { value: string; label: string; emoji: string; desc: string; excludes?: Record<string, string[]> }[] = [
  { value: 'friend', label: tk('好朋友'), emoji: '🤝', desc: '' },
  { value: 'roommate', label: tk('住在一起的室友'), emoji: '🏠', desc: '' },
  { value: 'childhood', label: tk('青梅竹马'), emoji: '🌱', desc: '' },
  { value: 'lover', label: tk('恋人'), emoji: '💗', desc: '' },
]

type Opt = { value: string; label: string; desc?: string; emoji?: string; excludes?: Record<string, string[]> }

/** 首次引导只有四题：C1 心海该怎么叫你 / C4 你们是什么关系 / C6 心海懂多少东西 / C9 心海的作息。 */
export function questions(lang: Lang = getLang()): OnboardingQuestion[] {
  const t = (zh: string) => tFor(lang, zh)
  const tr = <T extends Opt>(o: T): T => ({ ...o, label: t(o.label), ...(o.desc ? { desc: t(o.desc) } : {}) })
  return [
    { id: 'userName', title: t('心海该怎么叫你？'), type: 'text', placeholder: t('比如：小明、老板、主人'), optional: true, default: '',
      hint: t('不填的话心海就直接叫你「你」') },
    { id: 'relation', title: t('你们是什么关系？'), type: 'single', optional: true, default: 'friend', options: RELATIONS.map(tr) },
    { id: 'knowledge', title: t('心海懂多少东西？'), type: 'single', optional: true, default: 'normal', options: KNOWLEDGE.map(tr),
      hint: t('以后在设置里也能改。让心海干活的时候，不懂的心海会去查') },
    { id: 'sleep', title: t('心海的作息'), type: 'single', optional: true, default: 'normal', options: SLEEP.map(({ value, label, emoji, desc }) => tr({ value, label, emoji, desc })) },
  ]
}
