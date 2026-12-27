// Kokomi 安装/卸载引导器（WebView2 透明无边框窗口）。本地验收版 v3。
// 页面资源：同目录 guide.html + assets/ + art/（由 bin/web/guide 独立 Vite 入口构建，复用 src/ui/ConstellationSplash.tsx 与同一套 CSS）。
// 编译（.NET Framework 4.x csc，C# 5 语法）：
//   csc.exe /nologo /target:winexe /platform:x64 /out:..\assets\guide\KokomiGuide.exe ^
//     /r:System.Windows.Forms.dll /r:System.Drawing.dll ^
//     /r:..\assets\guide\Microsoft.Web.WebView2.Core.dll /r:..\assets\guide\Microsoft.Web.WebView2.WinForms.dll KokomiGuide.cs
//
// 模式：
//   KokomiGuide.exe --mode install --signal <dir> --installdir <dir> --pid <nsis pid>
//       idle「心海，等待着你…」-> 点击字幕 -> 同风格选项「迎接心海」「本次拒绝」
//         本次拒绝：写 <signal>\reject 并退出；NSIS（.onInit 等待循环）看到 reject 后退出安装器，不安装。
//         迎接心海：页面开始正向 React 星轨「心海，响应了你…」；本程序写 <signal>\accept，NSIS 继续静默安装
//         （SetSilent silent，无任何原生安装窗口；复制 TTS 附件、快捷方式、注册表全部在后台完成）。
//         本程序等到 NSIS 进程（--pid）退出且安装目录出现 Kokomi.exe 后发 state=done -> 页面渐隐 ->
//         以继承的环境自动启动安装好的 Kokomi.exe（安装后的首次启动由 Electron 的 React 星轨接手）-> 退出。
//   Uninstall Kokomi.exe（KokomiGuide.exe 的副本，位于安装目录根；同目录 guide\Kokomi-uninstall-core.exe 存在时为包装器）:
//       把安装目录\guide\ 复制到 %TEMP%\KokomiUninstallGuide-<pid>\，启动该副本：
//       KokomiGuide.exe --mode uninstall --installdir <dir> --temp <tempdir>。包装器随即退出以解除对安装目录的占用。
//       副本：idle 全亮「心海，不希望你离开…」-> 点击字幕 ->「下次再见」「本次拒绝」
//         本次拒绝：退出（不卸载）；下次再见：页面反向熄灭动画「心海，期待与你再次同行…」+ 后台静默启动
//         <installdir>\guide\Kokomi-uninstall-core.exe /S _?=<installdir>，等待完成 -> done -> 渐隐 -> 退出并延迟删除临时目录。
//   WebView2 回退：初始化失败（未装 WebView2 Runtime / SDK 加载失败）时写 reject 并显示内嵌错误文字后退出；不弹原生 MessageBox。
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace KokomiGuide
{
    static class Program
    {
        [DllImport("user32.dll")]
        static extern bool SetProcessDPIAware();

        [STAThread]
        static int Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string mode = Arg(args, "--mode");
            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            // v12 (2026-12-28): electron-builder 重装/升级时把旧卸载器复制到 %TEMP%\old-uninstaller.exe 运行，
            // 此时 AppDomain.BaseDirectory 是临时目录；安装目录由最后一个参数 _?=<dir> 给出，用它找到 <dir>\guide。
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i].StartsWith("_?=", StringComparison.OrdinalIgnoreCase))
                {
                    string parsedDir = args[i].Substring(3);
                    for (int j = i + 1; j < args.Length; j++) parsedDir += " " + args[j];
                    parsedDir = parsedDir.Trim().Trim('"');
                    if (parsedDir.Length > 0) baseDir = parsedDir.TrimEnd('\\');
                    break;
                }
            }
            // 卸载包装器模式：Uninstall Kokomi.exe 被放到安装目录根；引导器资源（含核心卸载器）在同级 guide\。
            string guideDir = Path.Combine(baseDir, "guide");
            string coreInGuide = Path.Combine(guideDir, "Kokomi-uninstall-core.exe");
            if (mode == null && File.Exists(coreInGuide) && File.Exists(Path.Combine(guideDir, "KokomiGuide.exe")))
            {
                // v12 (2026-12-28): 静默卸载（/S，含 electron-builder 重装/升级时传入的 --updated）直接运行核心卸载器，
                // 不弹出引导窗口，等待核心完成并返回其退出码；此前包装器忽略 /S，重装会被旧卸载器启动的引导器卡住。
                bool silent = false;
                foreach (string a in args)
                {
                    if (string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(a, "--updated", StringComparison.OrdinalIgnoreCase))
                        silent = true;
                }
                if (silent)
                {
                    try
                    {
                        bool hasDir = false;
                        string coreArgs = "";
                        foreach (string a in args)
                        {
                            if (a.StartsWith("_?=", StringComparison.OrdinalIgnoreCase)) hasDir = true;
                            if (coreArgs.Length > 0) coreArgs += " ";
                            bool quote = a.IndexOf(' ') >= 0 && !a.StartsWith("_?=", StringComparison.OrdinalIgnoreCase);
                            coreArgs += quote ? ("\"" + a.Replace("\"", "\\\"") + "\"") : a;
                        }
                        if (!hasDir) coreArgs += (coreArgs.Length > 0 ? " " : "") + "_?=" + baseDir;
                        string selfPath = Process.GetCurrentProcess().MainModule.FileName;
                        bool selfInInstall = false;
                        try { selfInInstall = Path.GetFullPath(selfPath).StartsWith(Path.GetFullPath(baseDir).TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase); } catch { }
                        if (selfInInstall)
                        {
                            // v12.1: direct silent uninstall (QuietUninstallString / script) runs from <installdir>\Uninstall Kokomi.exe.
                            // Copy self to a temp relay dir, relaunch with the same args (+_?=installdir) and exit at once, so the
                            // core uninstaller can remove the old Uninstall Kokomi.exe in the install dir (it is no longer locked).
                            string relayDir = Path.Combine(Path.GetTempPath(), "KokomiUninstallRelay-" + Process.GetCurrentProcess().Id.ToString());
                            Directory.CreateDirectory(relayDir);
                            string relayExe = Path.Combine(relayDir, "KokomiGuide.exe");
                            File.Copy(selfPath, relayExe, true);
                            ProcessStartInfo rpi = new ProcessStartInfo(relayExe, coreArgs);
                            rpi.UseShellExecute = false;
                            rpi.WorkingDirectory = relayDir;
                            Process.Start(rpi);
                            TryWriteLog("silent wrapper: relayed to temp " + relayExe + " args=" + coreArgs);
                            return 0;
                        }
                        // v12.1: old-uninstaller.exe (electron-builder reinstall/upgrade call, from its $PLUGINSDIR) or our temp relay
                        // copy. Run a temp copy of guide\Kokomi-uninstall-core.exe so the core does not lock <installdir>\guide
                        // (running it from there made uninstall return 2 and deleted the guide files before NSIS retried).
                        string tmpCoreDir = Path.Combine(Path.GetTempPath(), "KokomiUninstallCore-" + Process.GetCurrentProcess().Id.ToString());
                        Directory.CreateDirectory(tmpCoreDir);
                        string tmpCore = Path.Combine(tmpCoreDir, "Kokomi-uninstall-core.exe");
                        File.Copy(coreInGuide, tmpCore, true);
                        ProcessStartInfo spi = new ProcessStartInfo(tmpCore, coreArgs);
                        spi.UseShellExecute = false;
                        spi.WorkingDirectory = tmpCoreDir;
                        Process cp = Process.Start(spi);
                        cp.WaitForExit();
                        TryWriteLog("silent wrapper: temp core exited " + cp.ExitCode + " args=" + coreArgs);
                        try { Directory.Delete(tmpCoreDir, true); } catch { }
                        if (selfPath.IndexOf("KokomiUninstallRelay-", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            try
                            {
                                ProcessStartInfo cpi = new ProcessStartInfo("cmd.exe", "/c ping -n 2 127.0.0.1 > nul & del /f /q \"" + selfPath + "\" & rmdir \"" + Path.GetDirectoryName(selfPath) + "\"");
                                cpi.CreateNoWindow = true; cpi.UseShellExecute = false; cpi.WindowStyle = ProcessWindowStyle.Hidden;
                                Process.Start(cpi);
                            }
                            catch { }
                        }
                        return cp.ExitCode;
                    }
                    catch (Exception ex)
                    {
                        TryWriteLog("silent wrapper failed: " + ex.ToString());
                        return 3;
                    }
                }
                try
                {
                    string t = Path.Combine(Path.GetTempPath(), "KokomiUninstallGuide-" + Process.GetCurrentProcess().Id.ToString());
                    CopyDirectory(guideDir, t);
                    string exe = Path.Combine(t, "KokomiGuide.exe");
                    string a = "--mode uninstall --installdir \"" + baseDir + "\" --temp \"" + t + "\"";
                    ProcessStartInfo psi = new ProcessStartInfo(exe, a);
                    psi.UseShellExecute = false;
                    psi.WorkingDirectory = t;
                    Process.Start(psi);
                    return 0;
                }
                catch (Exception ex)
                {
                    TryWriteLog("wrapper failed: " + ex.ToString());
                    return 3;
                }
            }

            GuideForm form = new GuideForm(args);
            Application.Run(form);
            return form.ExitCode;
        }

        internal static string Arg(string[] args, string name)
        {
            if (args == null) return null;
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase)) return args[i + 1];
            }
            return null;
        }

        internal static void CopyDirectory(string src, string dst)
        {
            Directory.CreateDirectory(dst);
            foreach (string f in Directory.GetFiles(src))
            {
                string name = Path.GetFileName(f);
                if (string.Equals(name, "Kokomi-uninstall-core.exe", StringComparison.OrdinalIgnoreCase)) continue;
                if (string.Equals(name, "Uninstall Kokomi.exe", StringComparison.OrdinalIgnoreCase)) continue;
                string target = Path.Combine(dst, name);
                if (File.Exists(target))
                {
                    try { File.SetAttributes(target, FileAttributes.Normal); } catch { }
                }
                File.Copy(f, target, true);
            }
            foreach (string d in Directory.GetDirectories(src))
            {
                string name = Path.GetFileName(d);
                if (string.Equals(name, "guide", StringComparison.OrdinalIgnoreCase)) continue;
                CopyDirectory(d, Path.Combine(dst, name));
            }
        }

        internal static void TryWriteLog(string line)
        {
            try
            {
                string dir = Environment.GetEnvironmentVariable("KOKOMI_GUIDE_LOG_DIR");
                if (string.IsNullOrEmpty(dir)) dir = Path.GetTempPath();
                Directory.CreateDirectory(dir);
                File.AppendAllText(Path.Combine(dir, "KokomiGuide.log"), DateTime.Now.ToString("s") + " " + line + "\r\n");
            }
            catch { }
        }
    }

    sealed class GuideForm : Form
    {
        readonly string mode;
        readonly bool uninstall;
        readonly string signalDir;
        readonly string installDir;
        readonly string tempDir;
        readonly int watchPid;
        WebView2 webView;
        Label errorLabel;
        int exitCode = 3;
        bool allowClose = false;
        bool accepted = false;
        bool initFailed = false;

        public int ExitCode { get { return exitCode; } }

        public GuideForm(string[] args)
        {
            mode = Program.Arg(args, "--mode") ?? "install";
            uninstall = string.Equals(mode, "uninstall", StringComparison.OrdinalIgnoreCase);
            signalDir = Program.Arg(args, "--signal");
            installDir = Program.Arg(args, "--installdir");
            tempDir = Program.Arg(args, "--temp");
            int pid;
            int.TryParse(Program.Arg(args, "--pid") ?? "0", out pid);
            watchPid = pid;

            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.FromArgb(1, 2, 3);
            TransparencyKey = Color.FromArgb(1, 2, 3);
            ClientSize = new Size(1000, 700);
            try
            {
                Rectangle wa = Screen.FromPoint(Cursor.Position).WorkingArea;
                Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + (wa.Height - Height) / 2);
            }
            catch { StartPosition = FormStartPosition.CenterScreen; }
            KeyPreview = true;
            Text = "心海 · Kokomi";

            FormClosing += OnFormClosing;
            FormClosed += OnFormClosed;

            errorLabel = new Label();
            errorLabel.Dock = DockStyle.Fill;
            errorLabel.BackColor = Color.FromArgb(6, 16, 38);
            errorLabel.ForeColor = Color.FromArgb(230, 244, 255);
            errorLabel.Font = new Font("Microsoft YaHei UI", 12f, FontStyle.Regular);
            errorLabel.TextAlign = ContentAlignment.MiddleCenter;
            errorLabel.Visible = false;
            Controls.Add(errorLabel);

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.BackColor = Color.FromArgb(1, 2, 3);
            try { webView.DefaultBackgroundColor = Color.Transparent; } catch { }
            Controls.Add(webView);
            webView.BringToFront();

            Shown += delegate { StartAsync(); };
            Program.TryWriteLog("form shown: mode=" + mode + " installDir=" + installDir + " signal=" + signalDir + " pid=" + watchPid);
        }

        void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (!allowClose) e.Cancel = true;
        }

        void OnFormClosed(object sender, FormClosedEventArgs e)
        {
            try
            {
                string tmp = Path.GetTempPath().TrimEnd('\\');
                string d = tempDir;
                if (string.IsNullOrEmpty(d)) d = null;
                string wv = Path.Combine(tmp, "KokomiGuideWebView2-" + Process.GetCurrentProcess().Id.ToString());
                // v4: run the timed cleanup with the process TEMP as working directory (previously cmd inherited the
                // guide's own temp folder as cwd, so rmdir removed the contents but could not remove that empty folder).
                string cmd = "cd /d \"" + tmp + "\" & ping 127.0.0.1 -n 5 >nul & rmdir /s /q \"" + wv + "\"";
      cmd += " & del /f /q \"" + Path.Combine(tmp, "KokomiGuide.log") + "\"";
                if (d != null && !string.Equals(d.TrimEnd('\\'), tmp, StringComparison.OrdinalIgnoreCase)) cmd += " & rmdir /s /q \"" + d + "\"";
                try
                {
                    string sd = signalDir;
                    if (!string.IsNullOrEmpty(sd)) cmd += " & rmdir /s /q \"" + sd + "\"";
                }
                catch { }
                cmd += " & rmdir /s /q \"" + Path.Combine(tmp, "KokomiSignals") + "\"";
                cmd += " & rmdir /s /q \"" + Path.Combine(tmp, "KokomiGuide") + "\"";
                cmd += " & for /d %D in (\"" + Path.Combine(tmp, "KokomiUninstallGuide-*") + "\" \"" + Path.Combine(tmp, "KokomiGuideWebView2-*") + "\") do @rmdir /s /q \"%~fD\"";
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c " + cmd);
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                psi.WorkingDirectory = tmp;
                Process.Start(psi);
            }
            catch { }
        }

        // v4: synchronous best-effort directory removal (files already unlocked after the uninstall core exits).
        static void TryDeleteDir(string dir)
        {
            if (string.IsNullOrEmpty(dir)) return;
            try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch { }
        }

        // Remove the installer's leftover signal/guide temp folders and old isolated guide copies (never our own cwd while running).
        static void SweepOldGuideTemp()
        {
            try
            {
                string tmp = Path.GetTempPath();
                TryDeleteDir(Path.Combine(tmp, "KokomiSignals"));
                TryDeleteDir(Path.Combine(tmp, "KokomiGuide"));
                int me = Process.GetCurrentProcess().Id;
                foreach (string dir in Directory.GetDirectories(tmp, "KokomiUninstallGuide-*"))
                {
                    if (dir.EndsWith("-" + me.ToString(), StringComparison.OrdinalIgnoreCase)) continue;
                    TryDeleteDir(dir);
                }
                foreach (string dir in Directory.GetDirectories(tmp, "KokomiGuideWebView2-*"))
                {
                    if (dir.EndsWith("-" + me.ToString(), StringComparison.OrdinalIgnoreCase)) continue;
                    TryDeleteDir(dir);
                }
            }
            catch { }
        }

        async void StartAsync()
        {
            try
            {
                string resDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
                if (!File.Exists(Path.Combine(resDir, "guide.html"))) throw new Exception("未找到 guide.html（" + resDir + "）");
                string udf = Path.Combine(Path.GetTempPath(), "KokomiGuideWebView2-" + Process.GetCurrentProcess().Id.ToString());
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, udf, null);
                await webView.EnsureCoreWebView2Async(env);
                try { webView.DefaultBackgroundColor = Color.Transparent; } catch { }
                CoreWebView2 core = webView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.Settings.IsSwipeNavigationEnabled = false;
                core.Settings.IsBuiltInErrorPageEnabled = true;
                core.SetVirtualHostNameToFolderMapping("kokomi.guide", resDir, CoreWebView2HostResourceAccessKind.Allow);
                core.WebMessageReceived += OnWebMessage;
                core.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e)
                {
                    if (e.Uri == null || !e.Uri.StartsWith("https://kokomi.guide/", StringComparison.OrdinalIgnoreCase)) e.Cancel = true;
                };
                core.Navigate("https://kokomi.guide/guide.html?mode=" + mode);
                Program.TryWriteLog("webview ready, navigate guide.html?mode=" + mode);
            }
            catch (Exception ex)
            {
                FailInit(ex);
            }
        }

        void FailInit(Exception ex)
        {
            initFailed = true;
            Program.TryWriteLog("INIT FAILED: " + ex.ToString());
            // 不弹 Windows 原生对话框；写 reject 让 NSIS 退出安装器，窗口内显示错误文字后自动关闭。
            if (!uninstall) WriteSignal("reject");
            try
            {
                errorLabel.Text = "心海引导器需要系统 WebView2 运行时。\r\n请安装 Microsoft Edge WebView2 Runtime 后再试。\r\n\r\n" + ex.Message;
                errorLabel.Visible = true;
                errorLabel.BringToFront();
            }
            catch { }
            System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
            t.Interval = 6000;
            t.Tick += delegate { t.Stop(); CloseWith(3); };
            t.Start();
        }

        void WriteSignal(string name)
        {
            if (string.IsNullOrEmpty(signalDir)) return;
            try
            {
                Directory.CreateDirectory(signalDir);
                File.WriteAllText(Path.Combine(signalDir, name), "1");
                Program.TryWriteLog("signal " + name);
            }
            catch (Exception ex) { Program.TryWriteLog("signal failed " + name + ": " + ex.Message); }
        }

        void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string raw = "";
            try { raw = e.WebMessageAsJson ?? ""; } catch { }
            if (raw.IndexOf("\"ready\"", StringComparison.Ordinal) >= 0)
            {
                Program.TryWriteLog("page ready: " + raw);
                return;
            }
            if (raw.IndexOf("\"choose\"", StringComparison.Ordinal) < 0) return;
            bool accept = Regex.IsMatch(raw, "\"accept\"\\s*:\\s*true");
            Program.TryWriteLog("choose accept=" + accept + " raw=" + raw);
            if (!accept) { Reject(); return; }
            if (accepted) return;
            accepted = true;
            if (uninstall)
            {
                Thread th = new Thread(RunUninstallCore);
                th.IsBackground = true;
                th.Start();
            }
            else
            {
                WriteSignal("accept");
                Thread th = new Thread(RunInstallWait);
                th.IsBackground = true;
                th.Start();
            }
        }

        void Reject()
        {
            if (!uninstall) WriteSignal("reject");
            CloseWith(2);
        }

        void RunInstallWait()
        {
            try
            {
                if (watchPid > 0)
                {
                    Program.TryWriteLog("waiting for installer pid " + watchPid);
                    while (true)
                    {
                        try
                        {
                            Process p = Process.GetProcessById(watchPid);
                            if (p.HasExited) break;
                            p.WaitForExit(400);
                        }
                        catch { break; }
                    }
                }
                else if (!string.IsNullOrEmpty(signalDir))
                {
                    string doneFile = Path.Combine(signalDir, "done");
                    for (int i = 0; i < 4500 && !File.Exists(doneFile); i++) Thread.Sleep(200);
                    Thread.Sleep(1100);
                }
                Program.TryWriteLog("installer process ended; verifying installed files in " + installDir);
                bool ok = false;
                if (!string.IsNullOrEmpty(installDir))
                {
                    string exe = Path.Combine(installDir, "Kokomi.exe");
                    string un = Path.Combine(installDir, "Uninstall Kokomi.exe");
                    for (int i = 0; i < 160 && !ok; i++)
                    {
                        if (File.Exists(exe) && File.Exists(un)) ok = true;
                        else Thread.Sleep(250);
                    }
                    if (!ok)
                    {
                        PostState("error", "安装没有完成：未找到已安装的程序。");
                        return;
                    }
                    Thread.Sleep(900);
                    PostState("done", null);
                    Thread.Sleep(2000);
                    try
                    {
                        ProcessStartInfo psi = new ProcessStartInfo(exe);
                        psi.WorkingDirectory = installDir;
                        psi.UseShellExecute = false;
                        Process.Start(psi);
                        Program.TryWriteLog("started installed app: " + exe);
                    }
                    catch (Exception ex) { Program.TryWriteLog("start app failed: " + ex.Message); }
                    Thread.Sleep(250);
                    CloseWith(0);
                }
                else
                {
                    PostState("error", "缺少安装目录参数。");
                }
            }
            catch (Exception ex)
            {
                Program.TryWriteLog("RunInstallWait failed: " + ex.ToString());
                PostState("error", "等待安装完成时出错：" + ex.Message);
            }
        }

        void RunUninstallCore()
        {
            try
            {
                if (string.IsNullOrEmpty(installDir)) { PostState("error", "缺少安装目录参数。"); return; }
                string core = Path.Combine(installDir, "guide\\Kokomi-uninstall-core.exe");
                if (!File.Exists(core)) { PostState("error", "未找到卸载核心程序。"); return; }
                Program.TryWriteLog("starting uninstall core: " + core);
                ProcessStartInfo psi = new ProcessStartInfo(core, "/S _?=" + installDir);
                psi.UseShellExecute = false;
                psi.WorkingDirectory = Path.GetTempPath();
                Process p = Process.Start(psi);
                p.WaitForExit();
                Program.TryWriteLog("uninstall core exited with " + p.ExitCode + "; waiting for files to settle");
                bool gone = false;
                for (int i = 0; i < 120 && !gone; i++)
                {
                    if (!File.Exists(Path.Combine(installDir, "Kokomi.exe"))) gone = true;
                    else Thread.Sleep(250);
                }
                if (!gone) { PostState("error", "卸载没有完成：程序文件仍然存在。"); return; }
                // v4: automatic zero-residue cleanup: the uninstall core has exited, so its original copy in <installdir>\guide
                // is no longer locked; remove it, the now-empty install folder, and leftover signal/guide temp dirs.
                try
                {
                    SweepOldGuideTemp();
                    TryDeleteDir(Path.Combine(installDir, "guide"));
                    if (Directory.Exists(installDir) && Directory.GetFileSystemEntries(installDir).Length == 0) Directory.Delete(installDir);
                    Program.TryWriteLog("post-uninstall cleanup done: installDirExists=" + Directory.Exists(installDir));
                }
                catch (Exception cx) { Program.TryWriteLog("post-uninstall cleanup warning: " + cx.Message); }
                Thread.Sleep(600);
                PostState("done", null);
                Thread.Sleep(2100);
                CloseWith(0);
            }
            catch (Exception ex)
            {
                Program.TryWriteLog("RunUninstallCore failed: " + ex.ToString());
                PostState("error", "卸载时出错：" + ex.Message);
            }
        }

        void PostState(string phase, string message)
        {
            try
            {
                if (IsDisposed) return;
                BeginInvoke(new Action(delegate
                {
                    try
                    {
                        if (webView == null || webView.CoreWebView2 == null) return;
                        string json = "{\"type\":\"state\",\"phase\":\"" + phase + "\"";
                        if (!string.IsNullOrEmpty(message))
                        {
                            string esc = message.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r").Replace("\n", "\\n");
                            json += ",\"message\":\"" + esc + "\"";
                        }
                        json += "}";
                        webView.CoreWebView2.PostWebMessageAsJson(json);
                        Program.TryWriteLog("post state " + phase);
                    }
                    catch (Exception ex) { Program.TryWriteLog("PostWebMessage failed: " + ex.Message); }
                }));
            }
            catch { }
        }

        void CloseWith(int code)
        {
            exitCode = code;
            Program.TryWriteLog("close with " + code);
            try
            {
                if (IsDisposed) return;
                BeginInvoke(new Action(delegate
                {
                    allowClose = true;
                    Close();
                }));
            }
            catch { allowClose = true; }
        }
    }
}
