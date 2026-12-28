import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { api } from '../api.ts'
import { boot, errText, openPet, toast, useStore } from '../store.ts'
import { isMobileApp } from '../mobile/bridge.ts'
import { coarsePointer, petName } from '../util.ts'
import { Icon } from '../icons.tsx'
import { t } from '../i18n.ts'

interface DesktopShellBridge {
  saveFile?: (filename: string, content: string) => Promise<{ saved: boolean; canceled?: boolean; path?: string; error?: string }>
}

interface AndroidNativeBridge {
  exportJsonFile?: (filename: string, json: string) => string
  shareJsonFile?: (filename: string, json: string) => string
}

function getDesktopShell(): DesktopShellBridge | undefined {
  return (window as unknown as { openfishShell?: DesktopShellBridge }).openfishShell
}

function getAndroidNative(): AndroidNativeBridge | undefined {
  return (window as unknown as { OpenFishNative?: AndroidNativeBridge }).OpenFishNative
}

function formatDateStamp(d = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}

function safeFileName(name: string, fallback: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return cleaned || fallback
}

function canWebShareFile(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false
  if (typeof navigator.canShare !== 'function') return false
  try {
    return navigator.canShare({ files: [file] })
  } catch {
    return false
  }
}

export function BackupSection() {
  const petId = useStore(s => s.petId)
  const profile = useStore(s => s.profile)
  const onboarded = useStore(s => s.pets.find(p => p.id === s.petId)?.onboarded ?? !!s.profile)
  const name = petName(profile)
  const mobileApp = isMobileApp()

  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [shareable, setShareable] = useState<{ filename: string; json: string } | null>(null)
  const [copyable, setCopyable] = useState<{ filename: string; json: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setShareable(null)
    setCopyable(null)
  }, [petId, onboarded])

  const onExport = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const backup = await api.exportBackup(petId)
      const json = JSON.stringify(backup, null, 2)
      const filename = `kokomi-save-${safeFileName(backup.pet?.profile?.name || name, petId)}-${formatDateStamp()}.json`
      const m = backup.memories?.length ?? 0
      const c = backup.messages?.length ?? 0

      // 1. Desktop Electron shell native save dialog
      const desktopShell = getDesktopShell()
      if (typeof desktopShell?.saveFile === 'function') {
        const res = await desktopShell.saveFile(filename, json)
        if (res?.canceled) return
        if (!res?.saved) {
          toast(t('导出存档失败：{msg}', { msg: res?.error || 'canceled' }), 'error')
          return
        }
        toast(t('存档已导出（{m} 条记忆、{c} 条聊天记录）', { m, c }))
        return
      }

      // 2. Android Capacitor native bridge (MediaStore Downloads + FileProvider share)
      const androidNative = getAndroidNative()
      if (typeof androidNative?.exportJsonFile === 'function') {
        const raw = androidNative.exportJsonFile(filename, json)
        const res = JSON.parse(raw) as { ok?: boolean; location?: string; error?: string }
        if (!res?.ok) {
          toast(t('导出存档失败：{msg}', { msg: res?.error || 'unknown' }), 'error')
          return
        }
        setShareable({ filename, json })
        setCopyable(null)
        toast(res.location
          ? t('存档已保存到 {location}（{m} 条记忆、{c} 条聊天记录）', { location: res.location, m, c })
          : t('存档已导出（{m} 条记忆、{c} 条聊天记录）', { m, c }))
        return
      }

      // 3. Standard web browser download (+ Web Share / clipboard fallback on mobile web)
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 1000)

      const file = new File([blob], filename, { type: 'application/json' })
      const canShare = canWebShareFile(file)
      setShareable(canShare ? { filename, json } : null)
      setCopyable((mobileApp || coarsePointer()) && !canShare ? { filename, json } : null)

      toast(t('存档已导出（{m} 条记忆、{c} 条聊天记录）', { m, c }))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setExporting(false)
    }
  }

  const onShareExport = async () => {
    if (!shareable) return
    try {
      const androidNative = getAndroidNative()
      if (typeof androidNative?.shareJsonFile === 'function') {
        const raw = androidNative.shareJsonFile(shareable.filename, shareable.json)
        const res = JSON.parse(raw) as { ok?: boolean; error?: string }
        if (!res?.ok) {
          toast(t('分享存档失败：{msg}', { msg: res?.error || 'unknown' }), 'error')
        }
        return
      }
      const file = new File([shareable.json], shareable.filename, { type: 'application/json' })
      await navigator.share({ files: [file], title: shareable.filename })
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return
      toast(errText(e), 'error')
    }
  }

  const onCopyExport = async () => {
    if (!copyable) return
    try {
      await navigator.clipboard.writeText(copyable.json)
      toast(t('存档内容已复制到剪贴板'))
    } catch {
      toast(t('复制失败，请检查剪贴板权限'), 'error')
    }
  }

  const onFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || importing) return

    setImporting(true)
    try {
      const raw = await file.text()
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        toast(t('这不是有效的 Kokomi 存档文件'), 'error')
        return
      }
      if (!parsed || typeof parsed !== 'object' || (parsed as { format?: unknown }).format !== 'openfish-save-v1') {
        toast(t('这不是有效的 Kokomi 存档文件'), 'error')
        return
      }

      const backupObj = parsed as { pet?: { profile?: { name?: string }; syncId?: string }; memories?: unknown[]; messages?: unknown[] }
      if (onboarded) {
        const memCount = Array.isArray(backupObj.memories) ? backupObj.memories.length : 0
        const msgCount = Array.isArray(backupObj.messages) ? backupObj.messages.length : 0
        const ok = typeof window !== 'undefined' && typeof window.confirm === 'function'
          ? window.confirm(t(
              '这份存档与当前角色「{target}」不是同一个角色标识。继续覆盖将替换「{target}」的人设，并合并 {m} 条记忆和 {c} 条聊天记录。确定要覆盖吗？',
              { target: name, m: memCount, c: msgCount },
            ))
          : false
        if (!ok) return
      }

      // 导入只恢复内容到当前角色（界面不提供新建角色选项；不会更换 petId）。
      const res = await api.importBackup(parsed, petId)
      await boot()
      if (res?.petId) openPet(res.petId)
      const importedName = res?.profile?.name || backupObj.pet?.profile?.name || name
      toast(t('已导入「{name}」的存档（{m} 条记忆、{c} 条聊天记录）', {
        name: importedName,
        m: res?.importedMemories ?? 0,
        c: res?.importedMessages ?? 0,
      }))
    } catch (err) {
      toast(errText(err), 'error')
    } finally {
      setImporting(false)
    }
  }

  return (
    <section className="set-section" id="s-backup" aria-labelledby="s-backup-h">
      <h2 id="s-backup-h" tabIndex={-1}>{t('存档导出与导入')}</h2>
      <p className="set-desc">{t('把当前角色的人设、记忆和聊天记录打包成文件，方便在电脑和手机之间转移存档，也可以随时备份。存档不含 API Key。')}</p>

      <div className="row-actions" style={{ flexWrap: 'wrap', gap: 10 }}>
        <button type="button" className="btn" disabled={exporting || !onboarded} onClick={() => void onExport()}>
          <Icon name="down" size={16} />
          <span>{exporting ? t('导出中…') : t('导出「{name}」的存档', { name })}</span>
        </button>

        <button type="button" className="btn" disabled={importing} onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={16} />
          <span>{importing ? t('导入中…') : t('导入存档文件')}</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={e => void onFileChange(e)}
        />

        {shareable && (
          <button type="button" className="btn small" onClick={() => void onShareExport()}>
            <Icon name="external" size={15} />
            <span>{t('分享刚导出的存档')}</span>
          </button>
        )}

        {copyable && (
          <button type="button" className="btn small" onClick={() => void onCopyExport()}>
            <Icon name="copy" size={15} />
            <span>{t('复制存档内容')}</span>
          </button>
        )}
      </div>

    </section>
  )
}
