# Kokomi · 心海

Kokomi（珊瑚宫心海）是一款本地优先的 Windows 桌面陪伴应用：Electron 外壳、React / Vite 界面与本地 Node 服务组成完整桌面程序，支持文字对话、长期记忆、作息与主动问候、主题与字号自定义、自绘标题栏、星轨启动与首次引导、可选本地语音，以及“闲着的时候可以自己去刷”的浏览玩法与免打扰时段。另提供 Android 客户端，作为连接 Windows 端的局域网入口。

> 本项目是个人同人作品，与米哈游 / HoYoverse 没有隶属、赞助或认可关系。角色、素材与第三方软件的权利归各自权利人；许可与来源见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

## 下载与安装

- **Windows x64 主安装包（0.1.0-alpha.2）**：[GitHub Releases · v0.1.0-alpha.2](https://github.com/SangonomiyaSomi/Kokomi/releases/tag/v0.1.0-alpha.2)，附件 `Kokomi-0.1.0-alpha.2-win-x64.exe`。
- **Android 安装包（0.1.0-alpha.2）**：同一下载页的 `Kokomi-0.1.0-alpha.2-android.apk`。Android 端只作为连接 Windows 端 Kokomi 的另一个入口（局域网访问，数据与语音都在电脑上），不独立养心海；当前为 debug 签名安装包。**兼容范围见下方「Android 端兼容说明」**。
- **本地语音资源（可选，在 v0.1.0-alpha.1 的 Assets 下载）**：[GitHub Releases · v0.1.0-alpha.1](https://github.com/SangonomiyaSomi/Kokomi/releases/tag/v0.1.0-alpha.1)
  - `Kokomi-TTS-runtime.7z.001`
  - `Kokomi-TTS-runtime.7z.002`
  - `tts.7z`
- 需要本地语音时，把 `v0.1.0-alpha.2` 主安装包与从 `v0.1.0-alpha.1` 下载的上述三个语音文件放在同一文件夹，然后运行 `v0.1.0-alpha.2` 主安装包：安装器会把语音运行时解压到安装目录的 `resources\tts\`，把模型解压到 `%USERPROFILE%\.kokomi\tts\`。`v0.1.0-alpha.2` 的 Release 只上传 Windows 与 Android 安装包，不再重复上传语音附件。
- 只需要文字功能时，可只下载并运行 `v0.1.0-alpha.2` 主安装包。
- 系统要求：Windows 10 / 11 x64。
- 当前安装包为 Alpha 版本且未做代码签名；Windows SmartScreen 可能提示“未知发布者”，请按系统提示完成确认，并核对文件 SHA-256。

### Android 端兼容说明（0.1.0-alpha.2）

Android 端不是独立应用：它只作为连接 Windows 端 Kokomi 的局域网入口，聊天、记忆、设置与语音都在电脑端；当前 APK 为 **debug 签名测试包**，尚未做 release 签名与实体手机回归。

| 项目 | 说明 |
|---|---|
| 安装包声明 | `minSdkVersion 23`（Android 6.0 起可安装）、`targetSdkVersion 35` / `compileSdkVersion 35`（目标 Android 15）、Capacitor 7.6.11 |
| 已实测范围 | 仅 **Android 16（API 36，`google_apis` x86_64）模拟器**验收通过；未在实体手机、Android 6–15 或厂商定制系统上完成回归 |
| 推荐使用 | **Android 12 及以上**，并保持系统 **Android System WebView**（或厂商 WebView）为较新版本；Android 6–11 虽满足安装声明，但未验证，系统 WebView 过旧时页面可能无法运行（Capacitor 7.6.11 默认要求 Android System WebView ≥ 60、华为 WebView ≥ 10；本应用前端使用可选链等现代 JS 语法，实际需要更新的 WebView） |
| CPU 架构 | APK 内不含原生 `.so` 库，不挑 CPU 架构（ARMv7 / ARM64 / x86 等均可安装）；实际显示与脚本执行依赖系统 WebView |
| 不适用 | iPhone / iPad；HarmonyOS NEXT 等不再兼容 Android APK 的系统无法安装；HarmonyOS 2–4 等仍兼容 Android 的机型未实测，不保证可用 |
| 使用前提 | 需要一台运行中的 Windows 端 Kokomi（开启局域网访问并完成手机配对），手机与电脑处于同一可信局域网；当前使用明文 HTTP，仅建议在家庭 / 个人 Wi-Fi 使用 |

如果安装时系统提示“未知来源”或安全风险，是 debug 签名与侧载导致的正常提示；请在确认来源可信后自行决定是否继续安装。低于 Android 12 或使用深度定制系统的设备可能可以安装但无法正常运行，遇到问题请反馈机型号、Android 版本与 WebView 版本。

## 运行时资源占用

以下为实测的典型占用（内存单位按 1 MB = 1024² 字节、1 GiB = 1024³ 字节）；实际数值随对话、模型服务、页面内容与显卡驱动而波动。

### 主程序（不含本地语音）

- 以下为 alpha.1 阶段实测的典型数值（隔离数据目录，普通启动后停在首次引导界面，分别于启动后约 13 秒与 22 秒采样）；alpha.2 未重新标定。
- 进程：5 个（Electron 主进程、渲染进程、GPU 进程与 2 个 utility 进程）。
- **系统内存**：全部进程工作集合计约 581–585 MB；私有提交合计约 476–789 MB。
- **显存**：GPU 专用显存约 106 MB（Windows GPU 性能计数器对 Kokomi 相关实例的采样）。
- **CPU**：启动与星轨动画期间有活动；启动后 22 秒内累计约 7.8 CPU 秒，空闲待机时占用低。
- 建议：系统内存 8 GB 及以上；对显卡没有 CUDA 要求，普通集成显卡即可运行。

### 本地语音（可选，启用后）

测试环境：NVIDIA GeForce RTX 4070 Laptop GPU（8 GB 显存）、63 GiB 系统内存、v5turbo 模型。未启用本地语音时，以下占用不会产生。

| 项目 | NVIDIA 独显（CUDA，默认） | 无 NVIDIA 独显（CPU 回退） |
|---|---|---|
| 系统内存 | TTS 进程私有提交峰值约 9.1–9.2 GB；工作集峰值约 4.5 GB | 私有提交峰值约 10.3–10.4 GB；工作集峰值约 6.05–6.16 GB |
| 显存 / GPU | 模型加载后 PyTorch 显存分配约 1.70 GiB；合成时整卡显存已用峰 5.48–5.70 GiB（含系统与其他程序约 1.7–2.0 GiB 基线） | 使用 float32 CPU 计算，基本不占独显显存 |
| CPU | TTS 进程约 1.2–1.3 个逻辑核当量 | TTS 进程约 7.4–7.5 个逻辑核当量（PyTorch 默认 8 线程，几乎用满 8 核）；整机 CPU 合成窗口均值 66.5%、峰值 82% |
| GPU 利用率与功耗 | 合成窗口 GPU 利用率均值 27–32%（峰值 64–92%）；整卡功耗均值 36–40 W（峰值 51–83 W）；温度峰 56–58 °C | 独显基本闲置 |

- 建议：启用本地语音时，建议系统内存 16 GB 及以上，并准备 8 GB 显存档的 NVIDIA 独显（实测配置为 RTX 4070 Laptop 8 GB）。整卡显存峰值约 5.5–5.7 GiB，含系统与其他程序占用；可用显存不足时请先关闭其他占用显存的程序，或选择 CPU 回退。
- CPU 回退的生成速度约为独显的 1/8–1/10（短句约 8.33 倍耗时、中句约 9.78 倍耗时；约为实时的 2.2–2.5 倍时长，慢于实时）。
- 本地语音当前使用 NVIDIA CUDA（默认）或 CPU 回退；AMD/Intel 核显与 NPU 不在当前运行时的支持范围内。
- 首次启动约 13–15 秒后就绪（模型加载约 4 秒）。

## 下载与安装空间

以下为约数（1 GiB = 1024³ 字节）；下载大小指压缩后的文件，安装后大小指解压并写入磁盘后的占用。

| 内容 | 下载大小 | 安装后占用 |
|---|---:|---:|
| 主安装包 `Kokomi-0.1.0-alpha.2-win-x64.exe` | 约 134.5 MiB | 主程序约 0.36 GiB（约 389 MB，含安装引导界面） |
| Android 安装包 `Kokomi-0.1.0-alpha.2-android.apk` | 约 15.5 MiB | 仅手机端连接入口，数据保存在 Windows 端 |
| 本地语音运行时 `Kokomi-TTS-runtime.7z.001` + `.002` | 约 3.06 GiB | 约 8.95 GiB（安装目录 `resources\tts\`） |
| 本地语音模型 `tts.7z` | 约 1.48 GiB | 约 1.64 GiB（`%USERPROFILE%\.kokomi\tts\`） |
| **完整安装（主程序 + 本地语音）** | **约 4.67 GiB** | **约 10.95 GiB** |

- 只安装主程序时，下载约 134.4 MiB，磁盘占用约 0.36 GiB。
- 若保留下载的 4 个安装/压缩文件，还需另计约 4.67 GiB。
- 安装器直接解压到目标目录；建议至少预留与完整安装占用相当的可用磁盘空间。

## 主要特性

- **星轨启动与首次引导**：启动时播放约 10.7 秒的命之座星轨；首次引导按“外观 → 模型 → 其它”完成设置后自动进入主界面。
- **桌面界面**：无边框窗口与自绘标题栏；跟随系统、浅色、深色、深海蓝主题与字号调节；简体中文、繁體中文、English、日本語界面语言。
- **本地优先**：本地后端只监听 `127.0.0.1:5210`，本地语音服务只监听 `127.0.0.1:9880`；普通启动不开放调试端口。
- **对话与记忆**：聊天、长期记忆、动态与统计保存在本机；模型服务地址、密钥与模型选择由你自行配置。使用云端模型时，请求发送给你选择的模型服务提供方。
- **自动朗读**：语音合成完成后回复逐字出现并与语音同步；停止或失败时立即显示全文。
- **可选本地语音**：支持在设置中启用本地 TTS 与游戏内原声问候；没有本地语音资源时，所有文字功能照常工作。
- **她自己的时间**：可在「闲着的时候可以自己去刷」下设置「在以下时间段内不刷」，支持起始/结束时间与每天、周一到周五、法定工作日、法定节假日四种模式。
- **Android 入口**：安装 APK 后通过局域网配对连接电脑上的同一个心海，手机不保存独立角色数据。

## 本地语音（可选）

本地语音运行时与模型作为 **`v0.1.0-alpha.1` 的 Release 附件**提供（`v0.1.0-alpha.2` 的 Release 只提供 Windows 与 Android 安装包）。需要本地语音时，从 [`v0.1.0-alpha.1` 的下载页](https://github.com/SangonomiyaSomi/Kokomi/releases/tag/v0.1.0-alpha.1)下载三个语音附件，与 `v0.1.0-alpha.2` 主安装包放在同一文件夹后运行安装器，安装器会自动把它们解压到各自目录。也可以手动解压：把运行时内容放到安装目录的 `resources\tts\`，把模型内容放到 `%USERPROFILE%\.kokomi\tts\`（支持平铺或嵌套结构），然后在应用设置中启用本地语音。本地语音服务源码位于 [`tools/voice/`](tools/voice/)。没有本地语音资源时，所有文字功能照常工作。

## 数据目录

- 正式运行数据位于 `%USERPROFILE%\.kokomi`：包含配置、聊天与记忆数据库、日志、工作区与本地语音数据。
- 请勿将 API Key、Cookie、Token、真实对话等敏感信息提交到本仓库。

## 从源码构建

环境要求：Windows x64、Node.js `^22.18.0 || >=23.6.0` 与 npm；首次安装依赖需要网络。

```powershell
cd bin
npm install
npm install --prefix desktop
npm run build -w web
npm run typecheck
npm run typecheck -w web
cd desktop
npm run typecheck
npm run dist:win             # release/win-unpacked/Kokomi.exe
npm run dist:win:installer   # release/Kokomi-0.1.0-alpha.2-win-x64.exe
```

说明：`bin/tts-framework` 本地语音运行时为可选项；未准备该运行时的时候，构建产物包含主程序的文字功能。

## 源码结构

- `bin/src/` — 本地 Node 后端源码。
- `bin/web/` — React + Vite 前端、安装引导页面源码与前端资源（`public/`）。
- `bin/desktop/` — Electron 外壳源码、安装引导器源码与主程序资源（`assets/`）。
- `bin/mobile/` — Android 端（Capacitor）源码与生成的 Android 工程；构建产物与签名密钥不入库。
- `tools/voice/` — 可选本地语音服务源码与运行时构建脚本。
- `LICENSE`、`NOTICE.md` — 许可与第三方来源声明。

## 许可

- Kokomi 原创内容（原创人设、文档、前端与工具等）按根目录 [LICENSE](LICENSE) 的 **MIT + No Capture License（MITNC-1.1）** 发布。`NC` 指 No Capture，不是 NonCommercial；该许可属于源码可得许可（非 OSI 开源），具体授权、排除对象与条件以 `LICENSE` 原文为准。
- 桌面端基于 OpenFish 0.7.4 的衍生部分沿用上游 **MITNC-1.0**，许可全文见 `bin/LICENSE` 与 `bin/desktop/LICENSE`；上游来源、第三方组件与素材权利见 [NOTICE.md](NOTICE.md)。
- 使用、修改、分发或商业使用前请阅读 `LICENSE`、`NOTICE.md` 与相关第三方许可；角色、素材与第三方软件的权利仍归各自权利人。

## 致谢

感谢 **《原神》项目组**，让我认识**心海**，她是最美好的存在，我的一切。

感谢[Eas00000n](https://github.com/Eas00000n)的[Openfish](https://github.com/Eas00000n/OpenFish)、[persona-loop](https://github.com/Eas00000n/persona-loop)项目；[GPT-SoVITS](https://github.com/bilibili/GPT-SoVITS)项目提供地基。

感谢[深度求索](https://github.com/deepseek-ai)的[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)、[蓝色大肥鱼](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214)，让普通人能用自然语言编程，快速实现自己的想法。
