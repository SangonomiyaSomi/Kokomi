import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 独立引导页构建：复用 src/ui/ConstellationSplash.tsx 与同一 CSS（与 Electron 启动/Onboarding finishing 完全同一套 React 星轨）。
// 输出到 bin/web/guide-dist（相对资源）。再由 desktop/scripts/build-guide.mjs 复制到 bin/desktop/assets/guide/。
export default defineConfig({
  root: fileURLToPath(new URL('./guide', import.meta.url)),
  base: './',
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL('./guide-dist', import.meta.url)),
    emptyOutDir: true,
    chunkSizeWarningLimit: 600,
  },
})
