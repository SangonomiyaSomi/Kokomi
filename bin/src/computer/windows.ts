// Windows SendKeys helpers. The real Windows screen driver was never enabled (desktopSupported() is macOS-only),
// so only these pure key-combo helpers remain for the activity tests and future reuse.
import { t } from '../i18n/index.ts'

const KEYS: Record<string, string> = {
  arrowdown: '{DOWN}', arrowup: '{UP}', arrowleft: '{LEFT}', arrowright: '{RIGHT}', escape: '{ESC}', esc: '{ESC}', enter: '{ENTER}', return: '{ENTER}',
  tab: '{TAB}', space: ' ', pagedown: '{PGDN}', pageup: '{PGUP}', home: '{HOME}', end: '{END}', backspace: '{BACKSPACE}', delete: '{DEL}', f5: '{F5}',
}
/** 'ctrl+l' -> '^l' for SendKeys. */
export function sendKeys(combo: string): string {
  let mods = ''
  let key = ''
  for (const p of combo.toLowerCase().replace(/\s+/g, '').split('+')) {
    if (p === 'ctrl' || p === 'control' || p === 'cmd' || p === 'meta') mods += '^'
    else if (p === 'alt' || p === 'option') mods += '%'
    else if (p === 'shift') mods += '+'
    else key = KEYS[p] ?? (p.length === 1 ? escapeText(p) : '')
  }
  if (!key) throw new Error(t('不认识的按键 {k}', { k: combo }))
  return mods + key
}
export const escapeText = (s: string) => s.replace(/[+^%~(){}[\]]/g, (c) => `{${c}}`)
