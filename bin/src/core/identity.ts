// 心海是 Kokomi 唯一的角色：名字固定，内置头像只有一张。后端所有写入 profile 名字/头像的地方都以这里为准。
// （bin/web 只通过接口拿到这些值，不直接 import 本文件。）
import { KOKOMI_AVATAR_EMBEDDED } from './embedded-avatar.ts'
export { KOKOMI_AVATAR_EMBEDDED }
import { tk } from '../i18n/index.ts'

/** 她唯一的名字；任何改名请求都会被拒绝，初始化与重置也写这个名字。 */
export const KOKOMI_NAME = '珊瑚宫心海' // i18n-ok: fixed character name and stored value; shown through t() where localized
/** 唯一内置头像的 id（GET /api/avatars 与 PUT /api/avatar 只认它）。 */
export const KOKOMI_AVATAR_ID = 'kokomi'
/** 静态内置头像地址（官方图/心海证件照 透明底.png 的静态副本）；新用户使用内嵌 data URL。 */
export const KOKOMI_AVATAR = '/art/kokomi/avatar.png'
/** 旧版静态内置头像路径（旧数据兼容；已删除旧原创图，读取时映射到新默认证件照头像）。 */
export const KOKOMI_AVATAR_LEGACY = '/art/kokomi/avatar.jpg'
/** 名字锁定时的统一错误文案（HTTP 403 / 工具拒绝 / 内部 setName 都用这一句）；调用方用 t()/tFor() 取当前语言。 */
export const NAME_LOCKED_MESSAGE = tk('名字固定为珊瑚宫心海，不能修改')

/** 唯一新内置头像：内嵌的官方图证件照（透明底 PNG）data URL（不依赖外部选择/上传）；接口与设置工具都从这里取。 */
export const KOKOMI_BUILTIN_AVATARS = [{ id: KOKOMI_AVATAR_ID, url: KOKOMI_AVATAR_EMBEDDED, name: KOKOMI_NAME }] as const

/** 用户自己上传的头像沿用 /files/<id>（格式与原 setAvatar 的校验一致）。 */
export function isUploadedAvatarUrl(v: unknown): v is string {
  return typeof v === 'string' && /^\/files\/[\w./-]{1,200}$/.test(v) && !v.includes('..')
}

/**
 * 运行期允许写进 profile.avatar 的：内嵌内置头像、新静态内置头像、或用户上传的 /files/… 图。
 * 旧数据里的 /art/kokomi/avatar.jpg 不再请求已删除的旧原创图，而是映射到新默认证件照（内嵌）。
 * 旧内置/旧角色头像路径、emoji 等都不合新规范，统一回退到内嵌默认头像。
 */
export function normalizeAvatarUrl(v: unknown): string {
  if (v === KOKOMI_AVATAR || v === KOKOMI_AVATAR_EMBEDDED || isUploadedAvatarUrl(v)) return v
  if (v === KOKOMI_AVATAR_LEGACY) return KOKOMI_AVATAR_EMBEDDED
  return KOKOMI_AVATAR_EMBEDDED
}
