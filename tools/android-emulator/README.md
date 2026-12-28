# Kokomi 安卓模拟器无黑窗启动

Android SDK 的 `emulator.exe` 是控制台程序。从命令行或 Android Studio 直接启动时，Windows 会为它配一个
控制台宿主（看起来就是一直留着的「cmd 窗口」）；模拟器运行期间它的子进程 `qemu-system-x86_64.exe`
等会一直占着这个控制台，所以窗口要等模拟器完全退出、相关进程都结束后才消失。

## 用法

双击项目根目录（或桌面）上的 `Kokomi 安卓模拟器.lnk`，或直接双击本目录的 `launch-emulator.vbs`。
它在后台以隐藏窗口方式启动模拟器，不会再出现 cmd 黑窗；模拟器自己的界面正常显示。

也可以在命令行里调用（不会弹出控制台窗口）：

```powershell
wscript.exe //nologo "D:\Github Library\SangonomiyaKokomi\tools\android-emulator\launch-emulator.vbs"
```

默认启动 AVD `kokomi_api36`，参数为上一轮验证稳定的 `-gpu host -no-audio -memory 3072 -cores 2 -no-boot-anim`。
需要换 AVD 或追加参数时，把 AVD 名放在第一个参数，后续参数原样传给 `emulator.exe`：

```powershell
wscript.exe //nologo ".\launch-emulator.vbs" kokomi_api36 -no-snapshot-load
```

模拟器可执行文件按 `ANDROID_SDK_ROOT` / `ANDROID_HOME` 查找，找不到时使用本机的
`D:\AndroidDev\Sdk\emulator\emulator.exe`；AVD 目录按 `ANDROID_AVD_HOME` 查找，默认 `%USERPROFILE%\.android\avd`。

## 为什么这样就没有黑窗

`wscript.exe` 是图形子系统程序，自身不创建控制台；`WScript.Shell.Run(cmd, 0, False)` 以
`SW_HIDE` 启动 `emulator.exe`，于是模拟器附带的控制台宿主窗口从创建起就是隐藏的，
而模拟器自己的 Qt 界面窗口照常显示。以前那种直接 `Start-Process emulator.exe` 或从终端启动的方式，
仍然会留下那个可见的控制台窗口。
