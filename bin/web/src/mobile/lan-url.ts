// Pure LAN URL helpers shared by bridge.ts and UI modules (e.g. voicePlayer.ts).
// Deliberately has no React / i18n imports and no side effects at module load:
// the old voice tests replace `window` with an EventTarget and do not define `document`.
// It reads localStorage at call time, just like bridge.ts does.

function safeGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
  } catch {
    return null
  }
}

function isNativeCapacitorClient(): boolean {
  if (typeof window === 'undefined') return false
  const cap = (window as any).Capacitor
  if (!cap) return false
  if (typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return true
  const plat = typeof cap.getPlatform === 'function' ? cap.getPlatform() : cap.platform
  return plat === 'android' || plat === 'ios'
}

/** Same rule as bridge.isMobileApp(): Capacitor app, forced `?mobile=1` shell, or the stored mobile_force flag. */
export function isMobileClient(): boolean {
  if (typeof window === 'undefined') return false
  if (isNativeCapacitorClient()) return true
  if (typeof document === 'undefined') return false
  if (document.documentElement?.dataset?.shell === 'mobile') return true
  if (typeof location !== 'undefined' && /[?&]mobile=1\b/.test(location.search)) return true
  return safeGet('openfish:mobile_force') === '1'
}

function lanTarget(): { serverUrl: string; token: string } | null {
  try {
    const raw = safeGet('openfish:lan_config')
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.serverUrl === 'string' && parsed.serverUrl) {
      return {
        serverUrl: parsed.serverUrl.replace(/\/+$/, ''),
        token: typeof parsed.token === 'string' ? parsed.token : '',
      }
    }
  } catch { /* ignore */ }
  return null
}

export function withLanToken(url: string, token: string): string {
  if (!token || /[?&]token=/.test(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
}

/**
 * Resolve an asset/API URL for a phone connected over LAN to the Windows Kokomi server:
 * - /files/*, /api/activity/frame and /api/voice/<id> carry the paired token in the query because
 *   <img>, EventSource and <audio> cannot attach an Authorization header.
 * - /api/voice/<id> is the speech clip synthesized by the Windows TTS model (the phone never synthesizes TTS).
 * - /art/* stays bundled in the APK; everything else keeps its URL on desktop/offline.
 */
export function resolveLanAssetUrl(url: string | undefined | null): string {
  if (!url) return ''
  if (/^(data:|blob:|https?:\/\/)/i.test(url)) return url
  if (url.startsWith('/art/')) return url
  if (!isMobileClient()) return url
  if (safeGet('openfish:mobile_mode') === 'lan') {
    const lan = lanTarget()
    if (!lan?.serverUrl) return url
    const voice = /^\/api\/voice\/([^/?#]+)(?=$|[?#])/.exec(url)
    const isVoiceClip = !!voice && !['status', 'settings', 'cache'].includes(voice[1])
    if (
      url.startsWith('/files/')
      || url.startsWith('/api/activity/frame')
      || isVoiceClip
    ) {
      return withLanToken(`${lan.serverUrl}${url}`, lan.token)
    }
    if (url.startsWith('/')) return `${lan.serverUrl}${url}`
  }
  return url
}
