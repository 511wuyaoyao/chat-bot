// 监听 Windows 前台、锁屏与电源事件，通过标准输出发送活动边界。
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

public static class Foreground {
    delegate void Handler(IntPtr hook, uint evt, IntPtr hwnd, int obj, int child, uint thread, uint time);
    static readonly Handler callback = Changed;
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module, Handler handler, uint pid, uint thread, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint id);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int size);
    static readonly object gate = new object();
    static readonly JavaScriptSerializer json = new JavaScriptSerializer();
    static bool locked, suspended;

    static void Changed(IntPtr hook, uint evt, IntPtr hwnd, int obj, int child, uint thread, uint time) {
        lock (gate) {
            if (!locked && !suspended) Emit(hwnd, false);
        }
    }

    static void Emit(IntPtr hwnd, bool boundary, string reason = "switch") {
        var observedAt = DateTime.UtcNow.ToString("o");
        string executable = "", path = null;
        var title = new StringBuilder(512);
        uint id = 0;
        if (hwnd != IntPtr.Zero) {
            GetWindowThreadProcessId(hwnd, out id);
            GetWindowText(hwnd, title, title.Capacity);
            try {
                using (var process = Process.GetProcessById((int)id)) {
                    executable = process.ProcessName + ".exe";
                    path = process.MainModule.FileName;
                }
            } catch (Exception e) {
                // 进程已退出或无权读取路径时，仍传递切出事件。
                if (executable == "" && id != 0) Console.Error.WriteLine(e.GetType().Name);
            }
        }
        Console.WriteLine(json.Serialize(new { observedAt, executable, path, reason, pid = id, windowTitle = title.ToString(),
            isForeground = executable.Length > 0, boundary }));
    }

    static void Refresh(string reason = "initial") {
        bool paused = locked || suspended;
        Emit(paused ? IntPtr.Zero : GetForegroundWindow(), paused, reason);
    }

    public static void Run(bool once, int parent) {
        if (once) { Refresh(); return; }
        if (parent > 0) {
            var owner = Process.GetProcessById(parent);
            owner.Exited += delegate { Environment.Exit(0); };
            owner.EnableRaisingEvents = true;
            AppDomain.CurrentDomain.ProcessExit += delegate { owner.Dispose(); };
        }
        SystemEvents.SessionSwitch += delegate(object sender, SessionSwitchEventArgs e) {
            if (e.Reason != SessionSwitchReason.SessionLock && e.Reason != SessionSwitchReason.SessionUnlock) return;
            lock (gate) { locked = e.Reason == SessionSwitchReason.SessionLock; Refresh(locked ? "lock" : "unlock"); }
        };
        SystemEvents.PowerModeChanged += delegate(object sender, PowerModeChangedEventArgs e) {
            if (e.Mode == PowerModes.StatusChange) return;
            lock (gate) { suspended = e.Mode == PowerModes.Suspend; Refresh(suspended ? "suspend" : "resume"); }
        };
        // EVENT_SYSTEM_FOREGROUND，进程外回调。
        var hook = SetWinEventHook(3, 3, IntPtr.Zero, callback, 0, 0, 0);
        if (hook == IntPtr.Zero) throw new InvalidOperationException("SetWinEventHook failed");
        try {
            lock (gate) { Refresh(); }
            Application.Run();
        } finally { UnhookWinEvent(hook); }
    }
}
