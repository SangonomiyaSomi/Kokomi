import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { decide, discard, get, loadOlder, retry, set, setLiveOpen, setPet, useStore, type Msg } from '../store.ts'
import { resolveAssetUrl, type Approval, type CareRef, type ImageRef, type PetProfile, type ToolRun } from '../api.ts'
import { Icon, type IconName } from '../icons.tsx'
import { ViaMark } from './Channels.tsx'
import { coarsePointer, dayLabel, hm, isHakimi, isVideoFile, isWhale, petName, stickerAlt, stickerName, STICKERS, stickerSrc } from '../util.ts'
import { t, tk } from '../i18n.ts'
import { RichText } from './RichText.tsx'
import { Composer } from './Composer.tsx'
import { Avatar } from './Avatar.tsx'
import { Viewer } from './Viewer.tsx'
import { ActivityBar, KIND } from './Activity.tsx'
import './r4.css'
import './voice.css'
import { ensureVoiceInit, isVoiceHidden, toggleVoice, useVoiceState, voiceDisplayText, voiceEligible, voiceSyncMessages } from './voicePlayer.ts'

type Item =
  | { kind: 'divider'; key: string; ts: number }
  | { kind: 'group'; key: string; role: 'user' | 'pet'; msgs: Msg[] }
  | { kind: 'tools'; key: string; runs: ToolRun[] }
  | { kind: 'approval'; key: string; a: Approval }

export const GROUP_GAP = 3 * 60_000
export const DIVIDER_GAP = 15 * 60_000
const seenAt = new Map<string, number>()
/** Where each conversation was scrolled to, so coming back lands at the same spot. null = at the bottom. */
export const scrollMemory = new Map<string, number | null>()

function buildItems(messages: Msg[], tools: ToolRun[], approvals: Approval[]): Item[] {
  for (const a of approvals) if (!seenAt.has(a.id)) seenAt.set(a.id, Date.now())
  const oldest = messages[0]?.ts ?? 0
  type Ev = { ts: number; m?: Msg; t?: ToolRun; a?: Approval }
  const evs: Ev[] = [
    ...messages.map(m => ({ ts: m.ts, m })),
    ...tools.filter(x => x.startedAt >= oldest).map(x => ({ ts: x.startedAt, t: x })),
    ...approvals.map(a => ({ ts: seenAt.get(a.id)!, a })),
  ].sort((x, y) => x.ts - y.ts)
  const items: Item[] = []
  let lastTs = 0
  for (const e of evs) {
    const prev = items[items.length - 1]
    if (e.m) {
      const m = e.m
      if (!lastTs || m.ts - lastTs > DIVIDER_GAP || new Date(m.ts).getDate() !== new Date(lastTs).getDate())
        items.push({ kind: 'divider', key: 'd' + m.id, ts: m.ts })
      const last = items[items.length - 1]
      if (last.kind === 'group' && last.role === m.role && m.ts - last.msgs[last.msgs.length - 1].ts < GROUP_GAP && !m.replyTo) last.msgs.push(m)
      else items.push({ kind: 'group', key: 'g' + m.id, role: m.role, msgs: [m] })
      lastTs = m.ts
    } else if (e.t) {
      if (prev?.kind === 'tools') prev.runs.push(e.t)
      else items.push({ kind: 'tools', key: 't' + e.t.id, runs: [e.t] })
    } else if (e.a) items.push({ kind: 'approval', key: 'a' + e.a.id, a: e.a })
  }
  return items
}

/**
 * Keeps a timeline where the owner left it: follows new messages when at the bottom, stays put when older ones are
 * added above, and remembers the position per conversation. Returns what the scroller needs.
 */
export function useTimelineScroll(key: string, deps: { first?: string; last?: { id: string; mine: boolean } }, extra: unknown[],
  onNewBelow: (n: number | ((x: number) => number)) => void, loadMore: () => void) {
  const scroller = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const prevHeight = useRef(0)
  const firstId = useRef<string | undefined>(undefined)
  const lastId = useRef<string | undefined>(undefined)

  const toBottom = (smooth = false) => {
    const el = scroller.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    onNewBelow(0)
  }

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const { first, last } = deps
    if (firstId.current && first !== firstId.current && prevHeight.current) el.scrollTop += el.scrollHeight - prevHeight.current
    else if (!lastId.current && last) {
      const was = scrollMemory.get(key)
      if (typeof was === 'number') { el.scrollTop = was; atBottom.current = false } else toBottom()
    } else if (last && last.id !== lastId.current) {
      if (atBottom.current || last.mine) toBottom(true)
      else onNewBelow(n => (typeof n === 'number' ? n : 0) + 1)
    } else if (atBottom.current) toBottom()
    firstId.current = first
    lastId.current = last?.id
    prevHeight.current = el.scrollHeight
  }, [deps.first, deps.last?.id, ...extra])

  useEffect(() => {
    const el = top.current
    if (!el || !scroller.current) return
    const io = new IntersectionObserver(es => { if (es[0].isIntersecting && lastId.current) loadMore() }, { root: scroller.current, rootMargin: '400px 0px 0px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [key])

  const onScroll = () => {
    const el = scroller.current!
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    prevHeight.current = el.scrollHeight
    scrollMemory.set(key, atBottom.current ? null : el.scrollTop)
    if (atBottom.current) onNewBelow(0)
  }
  return { scroller, top, onScroll, toBottom }
}

export function Chat({ showHeader, showActivity }: { showHeader: boolean; showActivity: boolean }) {
  const petId = useStore(s => s.petId)
  const messages = useStore(s => s.messages)
  const tools = useStore(s => s.tools)
  const approvals = useStore(s => s.approvals)
  const typing = useStore(s => s.typing)
  const waiting = useStore(s => s.waiting)
  const hasMore = useStore(s => s.hasMore)
  const loaded = useStore(s => s.loaded)
  const loadingOlder = useStore(s => s.loadingOlder)
  const newBelow = useStore(s => s.newBelow)
  const profile = useStore(s => s.profile)
  const conn = useStore(s => s.conn)
  const thinkingOn = useStore(s => s.config?.ui.showThinking !== false && s.config?.human.thinking !== 'off')
  const [viewer, setViewer] = useState<{ images: ImageRef[]; i: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [dropped, setDropped] = useState<File[]>([])
  const voice = useVoiceState()
  const name = petName(profile)

  // Kokomi voice: read voice prefs once, then hand every newly arrived message to the shared player.
  // Layout effect: an auto-read reply is held back before the browser paints, so its full text never flashes first.
  useEffect(() => { ensureVoiceInit() }, [])
  useLayoutEffect(() => { voiceSyncMessages(petId, messages, loaded) }, [petId, messages, loaded])
  // Replies waiting for their local TTS stay out of the timeline; the typing dots stand in for them.
  const hiddenKey = messages.filter(m => isVoiceHidden(m.id)).map(m => m.id).join('|')
  const visibleMessages = useMemo(() => messages.filter(m => !isVoiceHidden(m.id)), [messages, hiddenKey])
  const items = useMemo(() => buildItems(visibleMessages, tools, approvals), [visibleMessages, tools, approvals])
  const last = visibleMessages[visibleMessages.length - 1]
  const { scroller, top, onScroll, toBottom } = useTimelineScroll('p:' + petId, { first: visibleMessages[0]?.id, last: last && { id: last.id, mine: last.role === 'user' } },
    [tools, approvals, typing, voice.revealTick, voice.preparing], n => set(s => ({ newBelow: typeof n === 'function' ? n(s.newBelow) : n })), () => void loadOlder())
  const jump = (mid: string) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-mid="${CSS.escape(mid)}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash')
  }

  const running = tools.some(x => x.state === 'running')
  const busy = typing || running || (waiting > 0 && Date.now() - waiting < 120_000)
  const voicePreparing = voice.preparing > 0
  const showTyping = typing || voicePreparing

  return (
    <section className="chat" aria-label={t('和{name}聊天', { name })}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={e => { if (e.currentTarget === e.target) setDragging(false) }}
      onDrop={e => {
        e.preventDefault(); setDragging(false)
        const files = [...e.dataTransfer.files].filter(f => f.type.startsWith('image/') || isVideoFile(f))
        if (files.length) setDropped(files)
      }}>
      {showHeader && <ChatHeader />}
      {showActivity && <ActivityBar />}
      {conn === 'reconnecting' && <div className="conn-banner" role="status">{t('连接断了，正在重新连上…')}</div>}
      <div className="scroller" ref={scroller} onScroll={onScroll}>
        <div ref={top} className="top-sentinel" />
        {loadingOlder && <div className="older-loading" role="status">{t('在往前翻聊天记录…')}</div>}
        {!hasMore && messages.length > 0 && <div className="history-start">{t('再往前就没有了，这是你们最早的聊天')}</div>}
        {!loaded && messages.length === 0 && <div className="state" role="status"><span className="spinner" /></div>}
        {loaded && messages.length === 0 && !typing && <EmptyChat />}
        <ol className="timeline">
          {items.map(it => <li key={it.key} className={'tl-' + it.kind}>{renderItem(it, setViewer, profile, petId, messages, jump)}</li>)}
          {showTyping && (
            <li className="tl-group">
              <div className="group pet">
                <Avatar profile={profile} size={36} />
                <div className="bubbles">
                  {typing && thinkingOn && <ThinkingLive />}
                  <TypingDots label={typing ? t('{name}正在输入', { name }) : t('心海正在准备语音')} />
                </div>
              </div>
            </li>
          )}
        </ol>
      </div>
      {newBelow > 0 && (
        <button type="button" className="new-pill" onClick={() => toBottom(true)}>
          <Icon name="down" size={18} />{t('{n} 条新消息', { n: newBelow })}
        </button>
      )}
      <Composer key={petId} target={{ kind: 'pet', id: petId }} name={name} busy={busy} dropped={dropped} onDroppedTaken={() => setDropped([])} />
      {dragging && <div className="drop-veil" aria-hidden="true"><div><Icon name="image" size={48} />{t('松手，把图片或视频放进输入框')}</div></div>}
      {viewer && <Viewer images={viewer.images} start={viewer.i} onClose={() => setViewer(null)} />}
    </section>
  )
}

export const ThinkingLive = () => (
  <div className="thought live"><span className="thought-toggle"><Icon name="brain" size={14} /><span className="thinking-dots">{t('她在想')}</span></span></div>
)
export const TypingDots = ({ label }: { label: string }) => (
  <div className="bubble pet typing-bubble" role="status" aria-label={label}>
    <span className="dot" /><span className="dot" /><span className="dot" />
  </div>
)

const wide = () => matchMedia('(min-width: 900px)').matches

/** Desktop with the side column closed: the way back to it, inside the header (so it never covers anything). */
export function ReopenLive() {
  const liveOpen = useStore(s => s.liveOpen)
  const profile = useStore(s => s.profile)
  if (!wide() || liveOpen) return null
  return (
    <button type="button" className="btn small live-reopen" onClick={() => setLiveOpen(true)}>
      <Icon name="panel" size={16} /><span>{t('关于{name}', { name: petName(profile) })}</span>
    </button>
  )
}

/** Who this is, what she is doing; the way to change her avatar and to her small settings card. */
export function ChatHeader() {
  const profile = useStore(s => s.profile)
  const status = useStore(s => s.status)
  const petId = useStore(s => s.petId)
  const muted = useStore(s => s.pets.find(p => p.id === s.petId)?.muted)
  const name = petName(profile)
  const isWide = wide()
  return (
    <header className="chat-head">
      <button type="button" className="avatar-btn" onClick={() => set({ avatarPicker: true })} aria-label={t('给{name}换头像', { name })} title={t('换头像')}>
        <Avatar profile={profile} size={36} />
      </button>
      <button type="button" className="chat-head-btn" onClick={() => isWide ? setLiveOpen(true) : set({ tab: 'live' })} aria-label={t('看看{name}在干嘛', { name })}>
        <span className="chat-head-text">
          <span className="chat-head-name">{name}{muted && <Icon name="muted" size={14} label={t('免打扰')} />}</span>
          <span className="chat-head-status">{status?.asleep ? t('睡着了') : status?.text || t('在线')}</span>
        </span>
        <Icon name="chevron" size={18} />
      </button>
      <button type="button" className="icon-btn" data-act="manage" onClick={() => set({ sheet: { kind: 'pet', id: petId } })} aria-label={t('管理{name}', { name })} title={t('管理{name}', { name })}>
        <Icon name="more" size={22} />
      </button>
      <ReopenLive />
    </header>
  )
}

function EmptyChat() {
  const profile = useStore(s => s.profile)
  return (
    <div className="empty-chat">
      {(isWhale(profile) || isHakimi(profile)) ? <img className="sticker" src={stickerSrc('sp1_14')} alt={stickerAlt('sp1_14')} width={128} height={128} /> : <Avatar profile={profile} size={96} />}
      <p>{t('这里还空空的。跟{name}打个招呼吧，她在等你说第一句话。', { name: petName(profile) })}</p>
    </div>
  )
}

function renderItem(it: Item, open: (v: { images: ImageRef[]; i: number }) => void, profile: ReturnType<typeof get>['profile'], petId: string, all: Msg[], jump: (id: string) => void): ReactNode {
  if (it.kind === 'divider') return <Divider ts={it.ts} />
  if (it.kind === 'tools') return <ToolLines runs={it.runs} />
  if (it.kind === 'approval') return <ApprovalCard a={it.a} />
  const pet = it.role === 'pet'
  return (
    <div className={'group ' + it.role}>
      {pet && (
        <button type="button" className="avatar-btn" onClick={() => set({ avatarPicker: true })} title={t('换头像')} aria-label={t('{name}的头像，点一下可以换', { name: petName(profile) })}>
          <Avatar profile={profile} size={36} />
        </button>
      )}
      <div className="bubbles">
        {it.msgs.map((m, i) => <Bubble key={m.clientId || m.id} m={m} petId={petId} all={all} jump={jump} open={open} firstOfActivity={!!m.activityId && it.msgs[i - 1]?.activityId !== m.activityId} />)}
        <div className="meta">{hm(it.msgs[it.msgs.length - 1].ts)}</div>
      </div>
    </div>
  )
}

export const Divider = ({ ts }: { ts: number }) => <div className="divider"><span>{dayLabel(ts)} {hm(ts)}</span></div>

// 用户发出的表情以文本 [表情：<中文标签>] 记在消息里（同时附带 sticker=<id>）；这里按新的 35 个中文标签还原成新表情。
// 旧标签（抱抱、早安…）返回 undefined：对应的旧贴图已删除，旧记录只会按原文本显示，绝不会去请求旧贴图目录。
export const stickerFromText = (s: string) => {
  const m = s.trim().match(/^\[表情[:：]([^\]]+)\]$/)
  return m ? STICKERS.find(x => x[1] === m[1])?.[0] : undefined
}

export function Thought({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="thought">
      <button type="button" className="thought-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevron" size={14} />{t('她在想什么')}
      </button>
      {open && <div className="thought-body" tabIndex={0} aria-label={t('她的思考过程')}>{text.trim()}</div>}
    </div>
  )
}

const VALID_STICKER_IDS = new Set(STICKERS.map(s => s[0]))
const STICKER_MARKER_RE = /^\[表情[:：][^\]]+\]$/

function StickerImg({ id }: { id: string }) {
  const customStickers = useStore(s => s.customStickers)
  const [failed, setFailed] = useState(false)
  const isCustom = id.startsWith('cs_')
  const cs = isCustom ? customStickers.find(x => x.id === id) : undefined
  // 内置：新表情的原图 /art/memes/<id>.<gif|png>（GIF 直接交给 <img> 播放动图）；自定义：后端返回的 /files/… 地址。
  // 未知或已退役的旧 id（huh、angry…）拿不到地址，只显示纯文本，绝不回退到已删除的旧图目录。
  const url = isCustom ? (cs ? resolveAssetUrl(cs.url) : '') : stickerSrc(id)
  useEffect(() => { setFailed(false) }, [url])
  if (isCustom) {
    if (!cs || !url || failed) {
      return <span className="sticker-text">{t('（{name}）', { name: cs?.label ?? t('自定义表情') })}</span>
    }
    return <img className="sticker custom" src={url} alt={t('表情：{name}', { name: cs.label })} width={128} height={128} loading="lazy" onError={() => setFailed(true)} />
  }
  if (failed || !url || !VALID_STICKER_IDS.has(id)) {
    return <span className="sticker-text">{t('（{name}）', { name: stickerName(id) })}</span>
  }
  return <img className="sticker" src={url} alt={stickerAlt(id)} width={128} height={128} loading="lazy" decoding="async" onError={() => setFailed(true)} />
}

/** Picture, sticker and the send state of one message; shared by the pet chat and the groups. */
export function MsgBody({ text, images, sticker, mine, whale: _whale, profile, open, children }: {
  text: string; images: ImageRef[]; sticker?: string; mine: boolean; whale?: boolean; profile?: PetProfile | null; open: (v: { images: ImageRef[]; i: number }) => void; children?: ReactNode
}) {
  const st = sticker || (mine ? stickerFromText(text) : undefined)
  const showText = text && !(st && (stickerFromText(text) || STICKER_MARKER_RE.test(text.trim())))
  return (
    <>
      {showText && <div className={'bubble ' + (mine ? 'user' : 'pet')}>{children}<RichText text={text} /></div>}
      {!showText && children}
      {images.length > 0 && (
        <div className={'pics n' + Math.min(images.length, 3)}>
          {images.map((im, i) => <Pic key={im.url + i} im={im} onOpen={() => open({ images, i })} />)}
        </div>
      )}
      {st && <StickerImg id={st} />}
    </>
  )
}

export function SendState({ m, onRetry, onDiscard }: { m: { local?: 'sending' | 'failed'; error?: string }; onRetry: () => void; onDiscard: () => void }) {
  if (m.local === 'sending') return <div className="msg-state">{t('发送中…')}</div>
  if (m.local !== 'failed') return null
  return (
    <div className="msg-state failed" role="alert">
      <span>{t('没发出去：{why}', { why: m.error ?? '' })}</span>
      <button type="button" className="chip" onClick={onRetry}><Icon name="retry" size={16} />{t('重新发送')}</button>
      <button type="button" className="chip ghost" onClick={onDiscard}>{t('不发了')}</button>
    </div>
  )
}

const msgPreview = (m: Msg) => m.care
  ? t('心意：{what}', { what: m.care.name })
  : (m.text || (m.sticker ? t('[表情]') : m.images.length ? t('[图片]') : ''))

// ---- Kokomi voice add-on (local only; see bin/README.md) ----
/**
 * 朗读她的一条气泡：状态来自全局单播控制器（voicePlayer.ts），
 * 因此手动点击、自动队列、停止与重试在全部气泡之间保持一致；未接 TTS 时不显示。
 */
function VoicePlay({ id, text, petId }: { id: string; text: string; petId: string }) {
  const voice = useVoiceState()
  if (!voiceEligible(text) || !voice.ready || !voice.ttsAvailable) return null
  const state = voice.currentId === id ? voice.status : 'idle'
  const play = () => toggleVoice(id, petId)
  return (
    <div className="voice-row" data-voice-state={state}>
      <button type="button" className="voice-btn" onClick={play}
        aria-label={state === 'playing' ? t('停止朗读（合成语音）') : state === 'loading' ? t('取消朗读（合成语音）') : state === 'error' ? t('重试朗读（合成语音）') : t('朗读这条消息（合成语音）')}>
        <span className="voice-ic" aria-hidden="true">{state === 'playing' ? '■' : '▶'}</span>
        {state === 'loading' ? t('正在合成…') : state === 'playing' ? t('停止') : state === 'error' ? t('重试朗读') : t('朗读')}
      </button>
      <span className="voice-tag" title={t('由本机 GPT-SoVITS 心海语音模型合成，不是原声记录')}>{t('合成语音')}</span>
      {state === 'error' && <span className="voice-err" role="status">{t('语音暂不可用')}</span>}
      {(state === 'loading' || state === 'playing') && voice.queued > 0 && <span className="voice-queue">{t('后续 {n} 条', { n: voice.queued })}</span>}
    </div>
  )
}

function Bubble({ m, petId, all, jump, open, firstOfActivity }: {
  m: Msg; petId: string; all: Msg[]; jump: (id: string) => void; open: (v: { images: ImageRef[]; i: number }) => void; firstOfActivity?: boolean
}) {
  const profile = useStore(s => s.profile)
  const showThinking = useStore(s => s.config?.ui.showThinking !== false)
  const act = useStore(s => m.activityId ? s.activities[m.activityId] : undefined)
  const [picked, setPicked] = useState(false)
  // While auto-read is on, the bubble is typed out in step with its speech; otherwise this is just m.text.
  const shownText = voiceDisplayText(m.id, m.text)
  const target = m.replyTo ? all.find(x => x.id === m.replyTo) : undefined
  const reply = () => { setPet(petId, { replyTo: m.id }); setPicked(false) }
  const quote = m.replyTo && (
    <button type="button" className="quote" onClick={e => { e.stopPropagation(); if (target) jump(target.id) }} disabled={!target}>
      <b>{target ? (target.role === 'user' ? t('你') : petName(profile)) : ''}</b><span>{target ? msgPreview(target) : t('（这条消息找不到了）')}</span>
    </button>
  )
  return (
    <div className={'msg ' + m.role + (m.local ? ' ' + m.local : '') + (m.activityId ? ' remark' : '') + (picked ? ' picked' : '')} data-mid={m.id}
      onClick={e => { if (coarsePointer() && !m.local && !(e.target as HTMLElement).closest('button, a')) setPicked(!picked) }}>
      {m.role === 'pet' && m.thinking?.trim() && showThinking && <Thought text={m.thinking} />}
      {firstOfActivity && <span className="remark-mark"><Icon name="eye" size={14} />{act ? t(KIND[act.kind][1]) : t('边看边说的')}</span>}
      <div className="msg-row">
        <div className="msg-col">
          {m.care ? <>{quote}<CareCard care={m.care} /></> : <MsgBody text={shownText} images={m.images} sticker={m.sticker} mine={m.role === 'user'} profile={profile} open={open}>{quote}</MsgBody>}
          {m.role === 'pet' && !m.local && <VoicePlay id={m.id} text={m.text} petId={petId} />}
        </div>
        {!m.local && (
          <button type="button" className="reply-btn" onClick={reply} aria-label={t('回复这条')} title={t('回复')}><Icon name="reply" size={16} /></button>
        )}
      </div>
      {m.via && <ViaMark via={m.via} />}
      <SendState m={m} onRetry={() => retry(m.clientId!)} onDiscard={() => discard(m.clientId!)} />
    </div>
  )
}

/**
 * 旧聊天记录里「心意」纪念卡的图标（只读，不可点击；界面已不再有投喂 / 送礼入口）。
 * 以前放在 ui/room/CareTray.tsx，随着旧房间死代码一起删掉后只剩这一处用途，就搬到这里。
 * 后端若仍为历史记录带着旧图地址，图加载失败也没关系：message 卡片仍会显示名字与 emoji。
 */
function CareIcon({ item }: { item: Pick<CareRef, 'icon' | 'emoji' | 'name'> }) {
  return item.icon
    ? <img className="care-ico" src={item.icon} alt="" draggable={false} />
    : <span className="care-ico emoji" aria-hidden="true">{item.emoji}</span>
}

/** 旧版本留下的小心意记录：只保留一张安静的纪念卡，不再显示身体数值或喂养说法。 */
function CareCard({ care }: { care: CareRef }) {
  return (
    <div className="care-card" data-care={care.item}>
      <span className="care-pic"><CareIcon item={{ icon: care.icon, emoji: care.emoji, name: care.name }} /></span>
      <span className="care-text">
        <span className="care-what">{t('心意：{what}', { what: care.name })}</span>
      </span>
    </div>
  )
}

// a picture that no longer loads (file gone, or broken from the start) says so instead of showing a torn icon
function Pic({ im, onOpen }: { im: ImageRef; onOpen: () => void }) {
  const [bad, setBad] = useState(false)
  if (bad) return (
    <span className="pic broken" role="img" aria-label={t('图片打不开')}>
      <span><Icon name="image" size={22} />{t('图片打不开')}</span>
    </span>
  )
  return (
    <button type="button" className="pic" onClick={onOpen} aria-label={t('看大图')}>
      <img src={im.url} alt="" loading="lazy" width={im.width} height={im.height} onError={() => setBad(true)} />
    </button>
  )
}

const TOOL_ICON: Record<string, IconName> = { web: 'globe', search: 'search', file: 'file', read: 'file', write: 'file', shell: 'terminal', command: 'terminal', memory: 'shell', setting: 'gear', skill: 'spark' }
const toolIcon = (n: string): IconName => TOOL_ICON[Object.keys(TOOL_ICON).find(k => n.toLowerCase().includes(k)) ?? ''] ?? 'spark'
const STATE_TEXT: Record<ToolRun['state'], string> = { running: tk('进行中'), ok: tk('好了'), error: tk('没成功'), denied: tk('你没让做') }

function ToolLines({ runs }: { runs: ToolRun[] }) {
  return (
    <ul className="tools" aria-label={t('她用了的工具')}>
      {runs.map(r => <ToolLine key={r.id} r={r} />)}
    </ul>
  )
}

function ToolLine({ r }: { r: ToolRun }) {
  const [open, setOpen] = useState(false)
  const secs = r.endedAt ? Math.max(1, Math.round((r.endedAt - r.startedAt) / 1000)) : 0
  return (
    <li className={'tool ' + r.state}>
      <button type="button" className="tool-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tool-ic">{r.state === 'running' ? <span className="spinner" aria-hidden="true" /> : <Icon name={toolIcon(r.name)} size={18} />}</span>
        <span className="tool-label">{r.label}</span>
        <span className="tool-state">{t(STATE_TEXT[r.state])}{secs ? t(' · {n} 秒', { n: secs }) : ''}</span>
        <Icon name="chevron" size={16} />
      </button>
      {open && (
        <div className="tool-detail">
          {r.summary && <p>{r.summary}</p>}
          <div className="detail-label">{t('具体参数')}</div>
          <pre>{JSON.stringify(r.args, null, 2)}</pre>
        </div>
      )}
    </li>
  )
}

const RISK: Record<Approval['risk'], string> = {
  write: tk('会改动或新建你电脑上的文件'),
  command: tk('会在你的电脑上运行一条命令'),
  outside: tk('会碰到工作文件夹外面的东西'),
  public: tk('会把内容发到网上，别人能看到'),
  settings: tk('会改她自己的设置'),
}

function ApprovalCard({ a }: { a: Approval }) {
  const decided = useStore(s => s.decided[a.id])
  const profile = useStore(s => s.profile)
  const name = petName(profile)
  // the title comes from the server already in the pet's language; in Chinese it may or may not start with 想
  const title = /^想/.test(a.title) || !/^[\u4e00-\u9fff]/.test(a.title) ? a.title : t('想{what}', { what: a.title })
  return (
    <div className={'approval ' + a.risk + (decided ? ' decided' : '')} role="group" aria-label={t('{name}想做一件事，需要你同意', { name })}>
      <div className="approval-head"><Icon name={a.risk === 'settings' ? 'gear' : 'alert'} size={22} /><span>{t('{name}{what}', { name, what: title })}</span></div>
      <p className="approval-risk">{t('这件事{risk}。', { risk: RISK[a.risk] ? t(RISK[a.risk]) : t('需要你点头') })}</p>
      {a.detail && <pre className="approval-detail">{a.detail}</pre>}
      {decided ? (
        <p className="approval-done">{decided === 'allow' ? t('你允许了') : t('你没允许，她不会做')}</p>
      ) : (
        <div className="approval-actions">
          <button type="button" className="btn primary" onClick={() => void decide(a, 'allow')}><Icon name="check" size={18} />{t('允许')}</button>
          <button type="button" className="btn" onClick={() => void decide(a, 'deny')}>{t('不允许')}</button>
        </div>
      )}
    </div>
  )
}
