# Kokomi 来源与第三方声明

Kokomi（心海）桌面端是一个基于 OpenFish 0.7.4 的独立衍生作品，按 MITNC-1.0 许可发布；上游与衍生的许可全文见根目录 `LICENSE`、`bin/LICENSE` 与 `bin/desktop/LICENSE`（如与上游许可存在差异，以相应许可文件为准）。

## 随应用使用的第三方组件

- **Electron / Chromium**：MIT 等开源许可；安装后的应用随附 `LICENSE.electron.txt` 与 `LICENSES.chromium.html`。
- **React、Vite、esbuild** 等前端与构建工具：各自的开源许可。
- **7-Zip**：安装引导器使用其 7z 工具处理可选本地资源；许可全文见 `bin/desktop/assets/7z/License.txt`。
- **Microsoft Edge WebView2 SDK**：安装与卸载引导界面使用；相关 DLL 位于 `bin/desktop/assets/guide/`，使用受 Microsoft 软件许可条款约束。
- **GPT-SoVITS** 及其推理依赖：本地语音为可选功能，其代码、模型与权利归各自权利人；相关源码见 `tools/voice/`。
- **字体、图标、表情、语音等素材**：版权归各自权利人（包括游戏公司、配音演员、画师、字体作者等）；本项目为非官方、个人、非商业同人作品，与米哈游 / HoYoverse 无隶属或赞助关系。

本仓库内容仅用于个人、非商业学习与研究。使用、传播或再分发任何内容前，请自行确认拥有相应权利并遵守适用法律。
