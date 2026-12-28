#!/usr/bin/env node
// 定制 Kokomi 的 Capacitor Android 工程（可重复运行，幂等）：
//  - MainActivity 继承 Capacitor BridgeActivity；保留 OpenFishNative 的存档导出/分享桥；
//  - 允许局域网明文 HTTP（连 Windows 端 Kokomi 的 http://IP:5211）；通知/振动/网络权限；
//  - 不设启动动画：去掉 Capacitor 默认 Theme.SplashScreen / @drawable/splash，启动主题仅深蓝窗口底色，
//    Android 12+ 只留下系统强制的静态图标启动（无延时、无自定义动画）；
//  - Kokomi 图标（assets/android/mipmap-*，由 scripts/generate-icons.ps1 生成）与自适应图标；
//  - 版本号取 bin/package.json。
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const MOBILE_DIR = resolve(__dirname, '..')
const BIN_DIR = resolve(MOBILE_DIR, '..')
const ANDROID_DIR = join(MOBILE_DIR, 'android')
const APP_MAIN = join(ANDROID_DIR, 'app', 'src', 'main')
const RES_DIR = join(APP_MAIN, 'res')

if (!existsSync(ANDROID_DIR)) {
  console.error('[prepare-android] android/ not found yet. Run `npx cap add android` in bin/mobile first.')
  process.exit(1)
}

const rootPkg = JSON.parse(readFileSync(join(BIN_DIR, 'package.json'), 'utf8'))
const APP_VERSION = String(rootPkg.version || '0.1.0-alpha.2').trim()
const APP_VERSION_CODE = 2

function write(rel, content) {
  const p = join(APP_MAIN, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, content, 'utf8')
}

// ---------- 1. MainActivity.java ----------
{
  const src = join(MOBILE_DIR, 'android-src', 'MainActivity.java')
  const dest = join(APP_MAIN, 'java', 'app', 'kokomi', 'android', 'MainActivity.java')
  if (!existsSync(src)) throw new Error(`MainActivity source missing: ${src}`)
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(src, dest)
  console.log('[prepare-android] Installed MainActivity.java (no local pet engine; OpenFishNative backup bridge; media autoplay allowed)')
}

// ---------- 2. network security config + manifest ----------
write('res/xml/network_security_config.xml', `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`)

{
  const manifestPath = join(APP_MAIN, 'AndroidManifest.xml')
  if (!existsSync(manifestPath)) throw new Error(`AndroidManifest.xml not found: ${manifestPath}`)
  let xml = readFileSync(manifestPath, 'utf8')
  const perms = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.VIBRATE',
  ]
  for (const perm of perms) {
    if (!xml.includes(perm)) {
      xml = xml.replace(/<manifest\b[^>]*>/, m => `${m}\n    <uses-permission android:name="${perm}" />`)
    }
  }
  xml = xml.replace(/<application\b([^>]*)>/, (full, attrs) => {
    let next = attrs
    if (/android:usesCleartextTraffic=/.test(next)) next = next.replace(/android:usesCleartextTraffic="[^"]*"/, 'android:usesCleartextTraffic="true"')
    else next += '\n        android:usesCleartextTraffic="true"'
    if (/android:networkSecurityConfig=/.test(next)) next = next.replace(/android:networkSecurityConfig="[^"]*"/, 'android:networkSecurityConfig="@xml/network_security_config"')
    else next += '\n        android:networkSecurityConfig="@xml/network_security_config"'
    return `<application${next}>`
  })
  xml = xml.replace(/<activity\b([^>]*MainActivity[^>]*)>/, (full, attrs) => {
    let next = attrs
    if (/android:windowSoftInputMode=/.test(next)) next = next.replace(/android:windowSoftInputMode="[^"]*"/, 'android:windowSoftInputMode="adjustResize"')
    else next += '\n            android:windowSoftInputMode="adjustResize"'
    return `<activity${next}>`
  })
  writeFileSync(manifestPath, xml, 'utf8')
  console.log('[prepare-android] Patched AndroidManifest.xml (network/notifications, cleartext LAN HTTP, adjustResize)')
}

// ---------- 3. version code/name ----------
{
  const gradlePath = join(ANDROID_DIR, 'app', 'build.gradle')
  if (existsSync(gradlePath)) {
    let src = readFileSync(gradlePath, 'utf8')
    src = src.replace(/versionCode\s*=?\s*\d+/, m => (m.includes('=') ? `versionCode = ${APP_VERSION_CODE}` : `versionCode ${APP_VERSION_CODE}`))
    src = src.replace(/versionName\s*=?\s*["'][^"']*["']/, m => (m.includes('=') ? `versionName = "${APP_VERSION}"` : `versionName "${APP_VERSION}"`))
    writeFileSync(gradlePath, src, 'utf8')
    console.log(`[prepare-android] app/build.gradle -> v${APP_VERSION} (${APP_VERSION_CODE})`)
  }
}

// ---------- 4. launch: no splash, plain deep-blue window ----------
write('res/values/kokomi_colors.xml', `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="kokomi_splash">#071330</color>
</resources>
`)
// Android 11 and below: the window is simply dark blue while the local WebView (or the connect screen) appears.
write('res/values/styles.xml', `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="Theme.AppCompat.Light.NoActionBar">
        <item name="colorPrimary">@color/colorPrimary</item>
        <item name="colorPrimaryDark">@color/colorPrimaryDark</item>
        <item name="colorAccent">@color/colorAccent</item>
    </style>

    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">@null</item>
    </style>

    <!-- 不继承 Theme.SplashScreen、不显示 @drawable/splash：打开快，直接进 WebView 配对页。 -->
    <style name="AppTheme.NoActionBarLaunch" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:windowBackground">@color/kokomi_splash</item>
        <item name="android:background">@color/kokomi_splash</item>
    </style>
</resources>
`)
// Android 12+ 系统强制有一个静态启动画面；只设置深蓝底与静态图标，不设自定义/延时动画。
write('res/values-v31/styles.xml', `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBarLaunch" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:windowBackground">@color/kokomi_splash</item>
        <item name="android:windowSplashScreenBackground">@color/kokomi_splash</item>
        <item name="android:windowSplashScreenAnimatedIcon">@mipmap/ic_launcher</item>
        <item name="android:windowSplashScreenAnimationDuration">0</item>
    </style>
</resources>
`)

// launcher background: solid deep blue (same as the icon's night sky).
write('res/values/ic_launcher_background.xml', `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#071330</color>
</resources>
`)
write('res/drawable/ic_launcher_background.xml', `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#071330" />
</shape>
`)

// Remove Capacitor's default splash images / default launcher vector; nothing references them now.
for (const dir of readdirSync(RES_DIR)) {
  if (!/^drawable/.test(dir) || dir === 'drawable') continue
  const full = join(RES_DIR, dir)
  if (!existsSync(full)) continue
  for (const file of readdirSync(full)) {
    if (/^splash\.(png|webp|xml)$/i.test(file) || file === 'ic_launcher_foreground.xml') {
      rmSync(join(full, file), { force: true })
    }
  }
}
for (const file of ['splash.png', 'splash.webp', 'splash.xml']) {
  rmSync(join(RES_DIR, 'drawable', file), { force: true })
}

// ---------- 5. Kokomi launcher icons (all densities) ----------
const iconSrcRoot = join(MOBILE_DIR, 'assets', 'android')
if (existsSync(iconSrcRoot)) {
  for (const dir of readdirSync(iconSrcRoot)) {
    if (!/^mipmap-/.test(dir)) continue
    const srcDir = join(iconSrcRoot, dir)
    const destDir = join(RES_DIR, dir)
    mkdirSync(destDir, { recursive: true })
    for (const file of readdirSync(destDir)) {
      if (/^ic_launcher.*\.(webp|png|xml)$/i.test(file)) rmSync(join(destDir, file), { force: true })
    }
    for (const file of readdirSync(srcDir)) {
      if (/\.png$/i.test(file)) copyFileSync(join(srcDir, file), join(destDir, file))
    }
  }
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`
  write('res/mipmap-anydpi-v26/ic_launcher.xml', adaptive)
  write('res/mipmap-anydpi-v26/ic_launcher_round.xml', adaptive)
  console.log('[prepare-android] Installed Kokomi launcher icons + adaptive icon (deep blue #071330)')
} else {
  console.warn('[prepare-android] Warning: assets/android not generated yet (run scripts/generate-icons.ps1); keeping template icons')
}

// ---------- 6. Gradle wrapper: binary distribution only (faster download in CI/builds) ----------
{
  const wrapper = join(ANDROID_DIR, 'gradle', 'wrapper', 'gradle-wrapper.properties')
  if (existsSync(wrapper)) {
    let props = readFileSync(wrapper, 'utf8')
    props = props.replace(/-all\.zip/g, '-bin.zip')
    writeFileSync(wrapper, props, 'utf8')
  }
}

console.log('[prepare-android] Kokomi Android project ready for ./gradlew assembleDebug')
