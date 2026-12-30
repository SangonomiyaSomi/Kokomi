# Kokomi 来源与第三方声明

Kokomi（心海）桌面端是一个基于 OpenFish 0.7.4 的独立衍生作品。Kokomi 原创内容（原创人设、文档、前端与工具等）按根目录 `LICENSE` 的 **MIT + NO CLAUDE License（MITNC-1.0）** 发布，与上游 OpenFish 使用同一许可证；其中衍生自 OpenFish 0.7.4 的桌面端与后端的兼容/衍生部分沿用上游 **MITNC-1.0** 及原版权声明，许可全文见 `bin/LICENSE` 与 `bin/desktop/LICENSE`。根目录 `LICENSE` 的版权人署名为原创内容作者 SangonomiyaSomi，上游衍生文件继续保留 Eas00000n 的版权署名；各文件的版权与授权以相应许可原文为准。

## 随应用使用的第三方组件

- **Electron / Chromium**：MIT 等开源许可；安装后的应用随附 `LICENSE.electron.txt` 与 `LICENSES.chromium.html`。
- **React、Vite、esbuild** 等前端与构建工具：各自的开源许可。
- **7-Zip**：安装引导器使用其 7z 工具处理可选本地资源；许可全文见 `bin/desktop/assets/7z/License.txt`。
- **Microsoft Edge WebView2 SDK**：安装与卸载引导界面使用；相关 DLL 位于 `bin/desktop/assets/guide/`，使用受 Microsoft 软件许可条款约束。
- **GPT-SoVITS** 及其推理依赖：本地语音为可选功能，其代码、模型与权利归各自权利人；相关源码见 `tools/voice/`。
- **字体、图标、表情、语音等素材**：版权归各自权利人（包括游戏公司、配音演员、画师、字体作者等）；本项目为非官方、个人同人作品，与米哈游 / HoYoverse 无隶属或赞助关系。

使用、传播或再分发任何内容前，请遵守适用许可（根目录 `LICENSE`、上游 `bin/LICENSE` 与 `bin/desktop/LICENSE` 及第三方许可），自行确认拥有相应权利并遵守适用法律。
