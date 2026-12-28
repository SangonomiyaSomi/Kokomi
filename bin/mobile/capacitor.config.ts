import type { CapacitorConfig } from '@capacitor/cli'

// Kokomi Android 端只作为连接 Windows 端 Kokomi 的入口（局域网 + 配对）。
// 没有独立模式、没有启动动画：冷启动直接进入“连接电脑版”的配对页。
const config: CapacitorConfig = {
  appId: 'app.kokomi.android',
  appName: 'Kokomi',
  webDir: '../web/dist',
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
    Keyboard: {
      resize: 'native',
      resizeOnFullScreen: true,
    },
    StatusBar: {
      overlaysWebView: false,
    },
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#071330',
  },
}

export default config
