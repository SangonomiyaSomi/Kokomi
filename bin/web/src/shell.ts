// What the desktop app (Electron) may offer the page. Every method is optional: the same page also runs in a phone browser.
export interface OpenfishShell {
  openExternal?(url: string): unknown
  getOpenAtLogin?(): Promise<boolean> | boolean
  setOpenAtLogin?(on: boolean): unknown
  openPrivacySettings?(pane: 'screen' | 'accessibility'): unknown
  showHerBrowser?(): unknown // bring her own browser window to the front (e.g. to scan a login QR code)
  openHerLogin?(): Promise<{ ok: boolean; message?: string }> // open the owner's login window (shared with her browsing profile)
  revealWorkspace?(): unknown // her work folder in Finder / Explorer
  platform?: string
}
declare global { interface Window { openfishShell?: OpenfishShell } }

export const shell = (): OpenfishShell | undefined => window.openfishShell

export function openExternal(url: string) {
  const s = shell()
  if (s?.openExternal) { void s.openExternal(url); return }
  window.open(url, '_blank', 'noopener,noreferrer')
}
