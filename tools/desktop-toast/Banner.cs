// 复用不抢焦点的 WinUI 窗口，依次展示通知中心已收录的日历提醒。
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.Graphics;
using Windows.UI;

internal sealed class Banner : Window
{
    readonly List<(ToastCommand Command, uint Id)> queue = new();
    readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromSeconds(10) };
    readonly TextBlock heading = new() { FontSize = 13, Opacity = .75 };
    readonly TextBlock title = new()
    {
        FontSize = 18,
        FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
        TextTrimming = TextTrimming.CharacterEllipsis,
        TextWrapping = TextWrapping.Wrap,
        MaxLines = 2
    };
    readonly Button complete = new(), dismiss = new();
    readonly Func<bool> allowed;
    readonly Action<string, uint, string> reply;
    readonly IntPtr hwnd;

    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr window, int index);
    [DllImport("user32.dll")] static extern int SetWindowLongW(IntPtr window, int index, int value);

    static SolidColorBrush Brush(byte r, byte g, byte b) => new(Color.FromArgb(255, r, g, b));

    public Banner(Func<bool> allowed, Action<string, uint, string> reply)
    {
        this.allowed = allowed;
        this.reply = reply;
        hwnd = WinRT.Interop.WindowNative.GetWindowHandle(this);
        var presenter = (OverlappedPresenter)AppWindow.Presenter;
        presenter.IsResizable = presenter.IsMaximizable = presenter.IsMinimizable = false;
        presenter.SetBorderAndTitleBar(true, false);
        presenter.IsAlwaysOnTop = true;
        AppWindow.IsShownInSwitchers = false;
        // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
        SetWindowLongW(hwnd, -20, GetWindowLongW(hwnd, -20) | 0x08000080);
        var root = new Grid
        {
            RequestedTheme = ElementTheme.Dark,
            Background = Brush(36, 37, 41),
            Padding = new Thickness(18, 14, 18, 16),
            RowSpacing = 5
        };
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition());
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        var buttons = new Grid { ColumnSpacing = 10 };
        buttons.ColumnDefinitions.Add(new ColumnDefinition());
        buttons.ColumnDefinitions.Add(new ColumnDefinition());
        Grid.SetColumn(dismiss, 1);
        Grid.SetRow(title, 1);
        Grid.SetRow(buttons, 2);
        root.Children.Add(heading);
        root.Children.Add(title);
        root.Children.Add(buttons);
        foreach (var button in new[] { complete, dismiss })
        {
            button.HorizontalAlignment = HorizontalAlignment.Stretch;
            button.Height = 36;
            button.CornerRadius = new CornerRadius(6);
            buttons.Children.Add(button);
        }
        complete.Background = Brush(0, 103, 192);
        complete.Foreground = Brush(255, 255, 255);
        complete.Resources["ButtonBackgroundPointerOver"] = Brush(0, 116, 211);
        complete.Resources["ButtonBackgroundPressed"] = Brush(0, 86, 164);
        complete.Click += (_, _) => Choose("complete");
        dismiss.Click += (_, _) => Choose("dismiss");
        root.PointerEntered += (_, _) => timer.Stop();
        root.PointerExited += (_, _) => { if (queue.Count > 0) timer.Start(); };
        timer.Tick += (_, _) => { if (queue.Count > 0) Remove(queue[0].Command.Key); };
        Content = root;
    }

    public void Enqueue(ToastCommand command, uint id)
    {
        queue.Add((command, id));
        if (queue.Count == 1) Present();
    }

    void Choose(string action)
    {
        if (queue.Count == 0) return;
        var (command, id) = queue[0];
        Remove(command.Key);
        reply(command.Key, id, action);
    }

    public void Remove(string key)
    {
        var index = queue.FindIndex(entry => entry.Command.Key == key);
        if (index < 0) return;
        queue.RemoveAt(index);
        if (index != 0) return;
        timer.Stop();
        AppWindow.Hide();
        if (queue.Count > 0) Present();
    }

    void Present()
    {
        if (!allowed()) { queue.Clear(); return; }
        var command = queue[0].Command;
        var parts = command.Body.Split('\n', 2);
        heading.Text = parts.Length == 2 ? command.Title + "   ·   " + parts[0] : command.Title;
        title.Text = parts[^1];
        ToolTipService.SetToolTip(title, command.Body);
        complete.Content = command.CompleteLabel.TrimStart('✓', ' ');
        dismiss.Content = command.DismissLabel.TrimStart('×', ' ');
        var area = DisplayArea.Primary.WorkArea;
        int Px(int value) => (int)Math.Round(value * GetDpiForWindow(hwnd) / 96.0);
        int w = Px(370), h = Px(159), gap = Px(14);
        AppWindow.MoveAndResize(new RectInt32(area.X + area.Width - w - gap,
            area.Y + area.Height - h - gap, w, h));
        AppWindow.Show(false);
        timer.Start();
    }
}
