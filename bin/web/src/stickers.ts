// 第四轮：心海表情包（新）——前端唯一的内置表情来源。
// 与 artifacts/voice/kokomi-e2e/r4/memes-map.json、public/art/memes/index.json 保持同一组 id / 中文标签 / 文件名 / 顺序；
// 后端（bin/src）使用同一张映射，[sticker:<id>] 与发送时附带的 sticker 字段都按这里的 id 对齐。不要单独改 id 或文件。
// 图片是原样拷贝到 public/art/memes/ 的 GIF / PNG：GIF（其中 sp3_2、sp3_3、sp3_5、sp3_8 是 24 帧动图）必须直接交给 <img> 播放，
// 不要转成静态 canvas / webp 替换。自定义表情（id 以 cs_ 开头）不在这张表里：由后端 /api/stickers 返回，图片走 /files/。
// 这个模块是纯数据 + 纯函数，不碰 DOM，也不依赖 i18n：手机离线引擎（mobile/standalone.ts）与网页共用它。

export interface BuiltinSticker {
  /** 与后端 [sticker:<id>] 及 /api/messages 的 sticker 字段一致的 id，例如 sp1_9 */
  readonly id: string
  /** 中文标签：图片上写的字，也是用户发送时 [表情：<标签>] 里的名字（以 memes-map 为准） */
  readonly label: string
  /** public/art/memes/ 下的文件名（网页、PWA 离线缓存与手机 App 打包用的是同一份 public 资源） */
  readonly file: string
  readonly ext: 'gif' | 'png'
}

/** 35 个新的心海内置表情。 */
export const BUILTIN_STICKERS: readonly BuiltinSticker[] = [
  { id: 'n13_1', label: '还给我', file: 'n13_1.gif', ext: 'gif' },
  { id: 'n13_2', label: '能量上升', file: 'n13_2.gif', ext: 'gif' },
  { id: 'n13_3', label: '能量下降', file: 'n13_3.gif', ext: 'gif' },
  { id: 'n24_13', label: '别放水', file: 'n24_13.gif', ext: 'gif' },
  { id: 'n25_4', label: '思考', file: 'n25_4.gif', ext: 'gif' },
  { id: 'n25_3', label: '晕车', file: 'n25_3.gif', ext: 'gif' },
  { id: 'n9_8', label: '祈祷', file: 'n9_8.gif', ext: 'gif' },
  { id: 'n9_4', label: '好累', file: 'n9_4.gif', ext: 'gif' },
  { id: 'n9_5', label: '悠闲', file: 'n9_5.gif', ext: 'gif' },
  { id: 'n9_6', label: '摸鱼', file: 'n9_6.gif', ext: 'gif' },
  { id: 'sp1_1', label: '打卡成功', file: 'sp1_1.gif', ext: 'gif' },
  { id: 'sp1_10', label: '独门秘籍', file: 'sp1_10.gif', ext: 'gif' },
  { id: 'sp1_11', label: '有趣', file: 'sp1_11.gif', ext: 'gif' },
  { id: 'sp1_12', label: '探头', file: 'sp1_12.gif', ext: 'gif' },
  { id: 'sp1_13', label: '为难', file: 'sp1_13.gif', ext: 'gif' },
  { id: 'sp1_14', label: '比心', file: 'sp1_14.gif', ext: 'gif' },
  { id: 'sp1_15', label: '潜水中', file: 'sp1_15.gif', ext: 'gif' },
  { id: 'sp1_16', label: '灵感出现', file: 'sp1_16.gif', ext: 'gif' },
  { id: 'sp1_2', label: '种草了', file: 'sp1_2.gif', ext: 'gif' },
  { id: 'sp1_3', label: '快来看看', file: 'sp1_3.gif', ext: 'gif' },
  { id: 'sp1_4', label: '冲浪时间', file: 'sp1_4.gif', ext: 'gif' },
  { id: 'sp1_5', label: '快来看看（其二）', file: 'sp1_5.gif', ext: 'gif' },
  { id: 'sp1_6', label: '吃瓜', file: 'sp1_6.gif', ext: 'gif' },
  { id: 'sp1_7', label: '求关注', file: 'sp1_7.gif', ext: 'gif' },
  { id: 'sp1_8', label: '点赞', file: 'sp1_8.gif', ext: 'gif' },
  { id: 'sp1_9', label: '疑惑', file: 'sp1_9.gif', ext: 'gif' },
  { id: 'sp3_2', label: '启动', file: 'sp3_2.gif', ext: 'gif' },
  { id: 'sp3_3', label: '请', file: 'sp3_3.gif', ext: 'gif' },
  { id: 'sp3_5', label: '求求', file: 'sp3_5.gif', ext: 'gif' },
  { id: 'sp3_8', label: '来啦', file: 'sp3_8.gif', ext: 'gif' },
  { id: 'n39_11', label: '悄悄说', file: 'n39_11.png', ext: 'png' },
  { id: 'sp2_1', label: '没状态', file: 'sp2_1.png', ext: 'png' },
  { id: 'sp2_2', label: '复活了', file: 'sp2_2.png', ext: 'png' },
  { id: 'sp2_5', label: '收到', file: 'sp2_5.png', ext: 'png' },
  { id: 'sp2_8', label: '喜欢', file: 'sp2_8.png', ext: 'png' },
]

/** 新表情的公开静态目录（旧的贴图目录、hakimi 贴图目录已整体删除，不要回退到它们）。 */
export const MEMES_ART_BASE = '/art/memes'

const BY_ID: ReadonlyMap<string, BuiltinSticker> = new Map(BUILTIN_STICKERS.map(s => [s.id, s]))

/** 按名字（id / 标签 / 文件名 / 原始素材名，均不分大小写）查内置表情；找不到返回 undefined。 */
const BY_NAME: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>()
  for (const s of BUILTIN_STICKERS) {
    for (const k of [s.id, s.label, s.file]) m.set(k.toLowerCase(), s.id)
  }
  return m
})()

export const isBuiltinSticker = (id: string): boolean => BY_ID.has(id)
export const builtinSticker = (id: string): BuiltinSticker | undefined => BY_ID.get(id)

/** 内置表情 id → /art/memes/<file>；未知或旧 id（huh、angry…）与自定义 cs_ 返回空串，由调用方决定显示纯文本。 */
export function stickerSrc(id: string): string {
  const s = BY_ID.get(id)
  return s ? `${MEMES_ART_BASE}/${s.file}` : ''
}

/** 把 [sticker:…] / [表情：…] 里的名字（新 id 或中文标签）解析成内置表情 id；无法识别返回 undefined。 */
export function resolveBuiltinStickerName(raw: string): string | undefined {
  const k = raw.trim()
  if (!k) return undefined
  return BY_ID.has(k) ? k : BY_NAME.get(k.toLowerCase())
}
