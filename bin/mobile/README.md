# Kokomi Android 端（`bin/mobile`）

Kokomi 手机端只作为**连接 Windows 端 Kokomi 的另一个入口**：手机不独立养心海、不保存心海数据、没有独立模式。

- 打开后直接进入「连接电脑版（局域网）」：填电脑地址（如 `192.168.1.5:5211`）或粘贴扫码配对链接，输入 6 位配对码。
- 连上后看到的是 Windows 电脑上的同一个心海：聊天记录、记忆、动态、日记、身体/衣柜/天气、设置都在电脑上。
- 语音：由 Windows 端的 TTS 模型合成并缓存在电脑上，手机通过带配对 token 的 `/api/voice/<id>` 接收播放（APK 内没有本地 TTS 引擎，也不会在手机合成语音）。
- **不设启动动画**：不引入 Capacitor SplashScreen 插件或 `@drawable/splash`；启动主题只设深蓝 `#071330` 窗口底色，Android 12+ 仅保留系统强制的静态图标启动（`windowSplashScreenAnimationDuration=0`），随后立刻进入本地 WebView 的连接页；冷启动实测约 1.1–1.9 秒（模拟器）。

## 目录

| 路径 | 说明 |
|---|---|
| `capacitor.config.ts`、`package.json`、`package-lock.json` | Capacitor 7.6.11（`app.kokomi.android` / `Kokomi` / `../web/dist`） |
| `android/` | 生成的 Android 工程（已应用定制，可直接 Gradle 构建） |
| `android-src/MainActivity.java` | 壳入口：允许无手势媒体播放（朗读）、debug 包启用 WebView 调试、保留 `OpenFishNative` 存档导出/分享桥 |
| `scripts/prepare-android.mjs` | 可重复运行的定制脚本：Manifest 权限/明文 LAN、无 Splash 深蓝启动主题、自适应图标、版本号等 |
| `scripts/generate-icons.ps1` | 由 `bin/web/public/art/app-icon/icon-maskable-512.png` 生成各密度图标 |
| `assets/android/mipmap-*` | 生成的 Kokomi 图标（已纳入版本控制，供 `prepare-android.mjs` 复制） |

## 构建

要求：Node（仓库要求 22+）、JDK 21（如 Android Studio 自带 JBR 21）、Android SDK（`platforms;android-35`/`android-36`、`build-tools;35.0.0`、`platform-tools`）。需要设置 `ANDROID_HOME` 指向 SDK（或在 `android/local.properties` 写 `sdk.dir`）；`local.properties` 不入库。

```powershell
cd bin/mobile
npm install
npm run sync:web       # npx cap sync android + node scripts/prepare-android.mjs（使用已构建的 bin/web/dist）
cd android
.\gradlew.bat assembleDebug
# 产物：app/build/outputs/apk/debug/app-debug.apk
```

如修改了 `bin/web`，先在 `bin` 目录运行 `npm run build -w web`（或直接运行 `npm run sync`，会先构建 web）。图标重建：在 Windows PowerShell 5.1 中运行 `powershell -ExecutionPolicy Bypass -File scripts/generate-icons.ps1`。

## 启动主题与权限

- 启动：无自定义动画；Android 12+ 系统 Splash 仅显示深蓝背景与静态 Kokomi 图标（`windowSplashScreenAnimationDuration=0`）；窗口背景 `#071330`。
- 权限：`INTERNET`、`ACCESS_NETWORK_STATE`、`POST_NOTIFICATIONS`、`VIBRATE`；`usesCleartextTraffic="true"` + `network_security_config` 允许明文 HTTP 连接局域网电脑；`windowSoftInputMode=adjustResize`。
- 存储：App 只保存连接配置（`openfish:lan_config`：电脑地址、配对 token）与界面语言；聊天、动态、日记、语音缓存全部留在 Windows 端。旧独立模式在手机上留下的本地数据不再读取。

## 已做的验收（2026-12-28，摘要）

- 环境：Android 16（API 36，`google_apis` x86_64）模拟器 `medium_phone`，WHPX 加速；隔离的 Windows 核心服务（正式数据结构副本，5294 端口）+ 本机 mock LLM（5299）与 mock TTS（9782）。验收后临时副本已删除。
- 已验证：
  - 首次进入仅有连接电脑版入口，首屏文案为「在手机上陪心海过她的小日子」，与 HTML 均无 “OpenFish”、鱼/一条或旧独立模式文案；首次冷启动约 1.16–1.87 秒。
  - 手机界面粘贴配对链接 → 识别配对码 → 配对成功，进入电脑上的同一只心海（历史聊天记录、导航齐全）；`force-stop` 重开与覆盖安装都保留配对并直接回到主界面（冷启动约 1.15 秒）。
  - 手机发消息写入电脑库并收到心海回复（验收用 mock LLM）；
  - 动态页「让心海发一条」在电脑 `hub.db` 新增 `pet_id='main'` 的动态；「重写今天的日记」写回电脑 `kokomi.db` 的 `life_diary`；
  - 点「朗读」：Windows 端 `kokomi-voice` 向 TTS 服务申请合成（验收用 mock TTS，返回 38,444 B WAV），WAV 缓存在电脑 `kokomi-voice/`，手机通过 `http://<电脑>:5294/api/voice/<id>?pet=main&token=…` 播放完成（1.6 s，无错误）。
  - 从宿主机 LAN IP 访问（非回环）：`/api/pets` 无 token → 401，带配对 token → 200。
- 注意：
  - 模拟器通过 `10.0.2.2` 访问宿主机时，服务端看到的来源是宿主机回环地址，因此该地址下无 token 也会返回 200；这是模拟器网络映射特性。真实手机经局域网 IP 访问时必须带配对 token。
  - 未在实体 Android 手机上运行；验收使用 mock LLM（生成内容为占位文本）与 mock TTS（未加载真实 TTS 模型）。
  - 当前产物是 debug APK（默认 debug 签名，适合本地安装验收）；正式分发前需要 release 签名与真机回归。
  - 本地内网连接为明文 HTTP（与现有电脑端手机配对一致，仅用于信任的家庭/个人 Wi-Fi）。
