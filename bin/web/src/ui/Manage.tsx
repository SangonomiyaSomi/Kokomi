import type { Lang } from '../api.ts'
import { focusPet, patchPet, profileOf, set, useStore } from '../store.ts'
import { Icon } from '../icons.tsx'
import { Avatar } from './Avatar.tsx'
import { Dialog } from './Viewer.tsx'
import { LANG_NAMES, LANGS, t } from '../i18n.ts'

/** 心海的管理卡片。Kokomi 只有心海一位：没有新建/切换角色、建群、改名或移除；只保留头像、语言和免打扰。 */
export function Sheets() {
  const sheet = useStore(s => s.sheet)
  if (!sheet || sheet.kind !== 'pet' || !sheet.id) return null
  return <PetSheet id={sheet.id} />
}
const close = () => set({ sheet: null })

function PetSheet({ id }: { id: string }) {
  const sum = useStore(s => s.pets.find(p => p.id === id))
  const profile = useStore(() => profileOf(id))
  const lang = useStore(s => s.pets.find(p => p.id === id)?.lang ?? s.per[id]?.config?.lang)
  if (!sum) return null
  const shown = t('珊瑚宫心海')
  return (
    <Dialog wide title={t('{name}的设置', { name: shown })} onClose={close} actions={<button type="button" className="btn" onClick={close}>{t('关掉')}</button>}>
      <div className="pet-sheet">
        <div className="avatar-row">
          <Avatar profile={profile} size={64} />
          <div className="grow">
            <p className="muted">{sum.onboarded ? (sum.status?.asleep ? t('睡着了') : sum.status?.text || t('此刻很安静')) : t('还没有完成创建')}</p>
            <button type="button" className="btn small" onClick={() => set({ sheet: null, avatarPicker: true })}>{t('换头像')}</button>
          </div>
        </div>

        <div className="field">
          <span className="field-label" id={'pet-name-' + id}>{t('名字')}</span>
          <div className="inline-input">
            <span className="pet-name-fixed" aria-labelledby={'pet-name-' + id}>{shown}</span>
          </div>
        </div>

        <fieldset className="field">
          <legend className="field-label">{t('她说什么语言')}</legend>
          <div className="seg lang-seg" role="radiogroup" aria-label={t('她说什么语言')}>
            {LANGS.map(l => (
              <button key={l} type="button" role="radio" aria-checked={lang === l} aria-selected={lang === l} lang={l}
                onClick={() => void patchPet(id, { lang: l as Lang })}>{LANG_NAMES[l]}</button>
            ))}
          </div>
          <p className="hint">{t('平时她用这种语言。你用别的语言跟她说话，她就跟着你说。')}</p>
        </fieldset>

        <label className="toggle-row">
          <span className="toggle-text">{t('免打扰')}<small>{t('她的消息不响、不弹提示，只在列表里记个数')}</small></span>
          <input type="checkbox" checked={sum.muted} onChange={e => void patchPet(id, { muted: e.target.checked })} />
          <span className="switch" aria-hidden="true" />
        </label>

        <div className="row-actions">
          <button type="button" className="btn small" onClick={() => { focusPet(id); set({ sheet: null, tab: 'memory' }) }}><Icon name="shell" size={16} />{t('她的记忆')}</button>
          <button type="button" className="btn small" onClick={() => { focusPet(id); set({ sheet: null, tab: 'settings' }) }}><Icon name="gear" size={16} />{t('更多设置')}</button>
        </div>
      </div>
    </Dialog>
  )
}
