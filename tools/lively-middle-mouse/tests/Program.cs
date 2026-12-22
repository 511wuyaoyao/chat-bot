// 验证左键和中键原始位标志、拖动状态、真实消息与失去焦点后的手势清理。
using System;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Windows.Interop;
using System.Windows.Threading;
using Linearstar.Windows.RawInput.Native;
using Lively.Common.Helpers;
using Lively.Common.Helpers.Pinvoke;
using Lively.Core;
using Lively.Views.WindowMsg;

internal static class Program
{
    private static int assertions;

    [STAThread]
    private static void Main()
    {
        var input = new RawInputMsgWindow();
        var buttons = new List<RawInputMouseBtn>();
        input.MouseDownRaw += (_, e) => buttons.Add(e.Button);
        input.MouseUpRaw += (_, e) => buttons.Add(e.Button);
        var rawForward = typeof(RawInputMsgWindow).GetMethod("ForwardMiddleMouseButtons", BindingFlags.NonPublic | BindingFlags.Instance);
        rawForward.Invoke(input, new object[] { RawMouseButtonFlags.MiddleButtonDown | RawMouseButtonFlags.LeftButtonDown, 30, 40 });
        rawForward.Invoke(input, new object[] { RawMouseButtonFlags.MiddleButtonUp | RawMouseButtonFlags.MouseWheel, 30, 40 });
        rawForward.Invoke(input, new object[] { RawMouseButtonFlags.LeftButtonDown, 30, 40 });
        Check(buttons.Count == 2 && buttons.TrueForAll(button => button == RawInputMouseBtn.middle), "combined raw middle flags");
        buttons.Clear();
        var primaryForward = typeof(RawInputMsgWindow).GetMethod("ForwardPrimaryMouseButtons", BindingFlags.NonPublic | BindingFlags.Instance);
        primaryForward.Invoke(input, new object[] { RawMouseButtonFlags.LeftButtonDown | RawMouseButtonFlags.MouseWheel, 30, 40 });
        primaryForward.Invoke(input, new object[] { RawMouseButtonFlags.LeftButtonUp | RawMouseButtonFlags.RightButtonDown, 30, 40 });
        Check(buttons.Count == 3 && buttons[0] == RawInputMouseBtn.left && buttons[1] == RawInputMouseBtn.left && buttons[2] == RawInputMouseBtn.right, "combined raw primary flags");

        var wheels = new List<MouseWheelRawArgs>();
        input.MouseWheelRaw += (_, e) => wheels.Add(e);
        var wheelForward = typeof(RawInputMsgWindow).GetMethod("ForwardMouseWheel", BindingFlags.NonPublic | BindingFlags.Instance);
        wheelForward.Invoke(input, new object[] { RawMouseButtonFlags.MouseWheel | RawMouseButtonFlags.LeftButtonDown, (short)-120, -30, 40 });
        wheelForward.Invoke(input, new object[] { RawMouseButtonFlags.MouseHorizontalWheel, (short)30, 20, 40 });
        wheelForward.Invoke(input, new object[] { RawMouseButtonFlags.MouseWheel, (short)0, 20, 40 });
        Check(wheels.Count == 2 && wheels[0].Delta == -120 && wheels[0].X == -30 && !wheels[0].Horizontal, "vertical wheel signed delta and combined flags");
        Check(wheels[1].Delta == 30 && wheels[1].Horizontal, "horizontal high resolution wheel and zero guard");

        using var window = new HwndSource(new HwndSourceParameters("Lively middle mouse test")
        {
            Width = 10, Height = 10, PositionX = 100, PositionY = 100,
            WindowStyle = unchecked((int)0x80000000),
        });
        var messages = new List<(int Message, int Flags, short X, short Y)>();
        window.AddHook((IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled) =>
        {
            if (message == 0x207 || message == 0x208 || message == 0x200 || message == 0x201 || message == 0x202)
            {
                var packed = unchecked((uint)lParam.ToInt64());
                messages.Add((message, wParam.ToInt32(), unchecked((short)packed), unchecked((short)(packed >> 16))));
            }
            return IntPtr.Zero;
        });
        InputUtil.MouseMiddleButtonDown(window.Handle, 7, 8);
        InputUtil.MouseMoveWithMiddleButton(window.Handle, -12, -25);
        InputUtil.MouseMiddleButtonUp(window.Handle, -12, -25);
        Pump();
        Check(messages.Count == 3, "native middle message count");
        Check(messages[0] == (0x207, 0x10, 7, 8), "middle down includes pressed state");
        Check(messages[1] == (0x200, 0x10, -12, -25), "middle drag preserves signed coordinates");
        Check(messages[2] == (0x208, 0, -12, -25), "middle up clears pressed state");

        // 不构造桌面服务，只注入目标窗口；松开路径不应依赖当前焦点或设置对象。
        var core = (WinDesktopCore)RuntimeHelpers.GetUninitializedObject(typeof(WinDesktopCore));
        var leftTargets = new HashSet<IntPtr>();
        typeof(WinDesktopCore).GetField("leftMouseTargets", BindingFlags.NonPublic | BindingFlags.Instance).SetValue(core, leftTargets);
        var targets = new HashSet<IntPtr> { window.Handle };
        typeof(WinDesktopCore).GetField("middleMouseTargets", BindingFlags.NonPublic | BindingFlags.Instance).SetValue(core, targets);
        var release = typeof(WinDesktopCore).GetMethod("RawInput_MouseUpRaw", BindingFlags.NonPublic | BindingFlags.Instance);
        release.Invoke(core, new object[] { null, new MouseClickRawArgs(90, 80, RawInputMouseBtn.middle) });
        Pump();
        Check(targets.Count == 0, "release clears captured targets without settings");
        Check(messages.Count == 4 && messages[3] == (0x208, 0, -10, -20), "release returns to original window outside its bounds");
        targets.Add(IntPtr.Zero);
        release.Invoke(core, new object[] { null, new MouseClickRawArgs(90, 80, RawInputMouseBtn.middle) });
        Check(targets.Count == 0, "destroyed target is ignored and cleared");

        messages.Clear();
        InputUtil.MouseLeftButtonDown(window.Handle, 7, 8);
        InputUtil.MouseMoveWithLeftButton(window.Handle, -12, -25);
        InputUtil.MouseLeftButtonUp(window.Handle, -12, -25);
        InputUtil.MouseMove(window.Handle, 3, 4);
        Pump();
        Check(messages.Count == 4, "native left message count");
        Check(messages[0] == (0x201, 1, 7, 8), "left down includes pressed state");
        Check(messages[1] == (0x200, 1, -12, -25), "left drag keeps left state and signed coordinates");
        Check(messages[2] == (0x202, 0, -12, -25), "left up clears pressed state");
        Check(messages[3] == (0x200, 0, 3, 4), "hover does not report phantom side button");
        leftTargets.Add(window.Handle);
        var move = typeof(WinDesktopCore).GetMethod("RawInput_MouseMoveRaw", BindingFlags.NonPublic | BindingFlags.Instance);
        move.Invoke(core, new object[] { null, new MouseRawArgs(90, 80) });
        Pump();
        Check(messages[4] == (0x200, 1, -10, -20), "left drag survives focus change outside window");
        var primaryButton = InputUtil.IsMouseButtonsSwapped ? RawInputMouseBtn.right : RawInputMouseBtn.left;
        release.Invoke(core, new object[] { null, new MouseClickRawArgs(90, 80, primaryButton) });
        Pump();
        Check(leftTargets.Count == 0 && messages[5] == (0x202, 0, -10, -20), "left release clears capture without desktop focus");
        leftTargets.Add(IntPtr.Zero);
        release.Invoke(core, new object[] { null, new MouseClickRawArgs(90, 80, primaryButton) });
        Check(leftTargets.Count == 0, "destroyed left target is ignored and cleared");

        TestDesktopMouse();
        input.Close();
        System.Console.WriteLine($"PASS: {assertions} mouse regression checks");
    }

    private static void TestDesktopMouse()
    {
        var sent = new List<object>();
        var gate = new System.Threading.Tasks.TaskCompletionSource<bool>();
        int now = 100;
        var mouse = new Lively.Player.WebView2.DesktopMouseInput(
            data => { sent.Add(data); return sent.Count == 1 ? gate.Task : System.Threading.Tasks.Task.CompletedTask; },
            point => new System.Drawing.PointF(point.X / 2f, point.Y / 2f),
            error => throw new InvalidOperationException("Mouse dispatch failed", error),
            500, new System.Drawing.Size(4, 4), () => now);
        object Value(int i, string name) => sent[i].GetType().GetProperty(name).GetValue(sent[i]);
        mouse.Enqueue(0x200, new System.Drawing.Point(100, 80));
        for (int i = 0; i < 1000; i++) mouse.Enqueue(0x200, new System.Drawing.Point(i, i));
        mouse.Enqueue(0x201, new System.Drawing.Point(999, 999));
        for (int i = 0; i < 1000; i++) mouse.Enqueue(0x200, new System.Drawing.Point(i, i));
        mouse.Enqueue(0x202, new System.Drawing.Point(999, 999));
        gate.SetResult(true);
        Check(sent.Count == 5, "desktop queue coalesces moves without losing button edges");
        Check((float)Value(0, "x") == 50 && (float)Value(1, "x") == 499.5f, "desktop coordinates preserve original 200 percent DPI");
        Check((string)Value(2, "type") == "mousePressed" && (int)Value(2, "buttons") == 1, "desktop left press preserves buttons");
        Check((int)Value(3, "buttons") == 1 && (int)Value(4, "buttons") == 0, "desktop drag and release keep ordered button state");
        Check((string)Value(3, "button") == "left" && (string)Value(0, "button") == "none", "drag identifies left button while hover stays none");
        now = 200;
        mouse.Enqueue(0x201, new System.Drawing.Point(999, 999));
        Check((int)Value(5, "clickCount") == 2, "desktop double click keeps system timing");
        mouse.Leave();
        Check(sent.Count == 6, "desktop focus check does not interrupt active drag");
        mouse.Enqueue(0x202, new System.Drawing.Point(999, 999));
        mouse.Leave();
        Check(!mouse.IsInside && (float)Value(7, "x") < 0, "desktop real leave clears hover");
        mouse.Enqueue(0x207, new System.Drawing.Point(20, 30));
        Check(mouse.Buttons == 4 && (string)Value(8, "button") == "middle", "desktop middle uses protocol button bit");
        mouse.Enqueue(0x208, new System.Drawing.Point(20, 30));
        Check(mouse.Buttons == 0, "desktop middle release clears state");
        mouse.EnqueueWheel(new System.Drawing.Point(20, 30), -48, false);
        mouse.EnqueueWheel(new System.Drawing.Point(20, 30), 12, true);
        Check((string)Value(10, "type") == "mouseWheel" && (float)Value(10, "deltaY") == 48 && (float)Value(10, "deltaX") == 0, "wheel down uses positive CSS delta");
        Check((float)Value(11, "deltaX") == 12 && (float)Value(11, "x") == 10, "horizontal wheel preserves small delta and DPI coordinates");
        mouse.Dispose();
        mouse.Enqueue(0x200, new System.Drawing.Point(40, 50));
        mouse.EnqueueWheel(new System.Drawing.Point(40, 50), 48, false);
        Check(sent.Count == 12, "disposed desktop queue ignores input");
    }

    private static void Pump()
    {
        var frame = new DispatcherFrame();
        var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(40) };
        timer.Tick += (_, _) => { timer.Stop(); frame.Continue = false; };
        timer.Start();
        Dispatcher.PushFrame(frame);
    }

    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException(name);
        assertions++;
    }
}
