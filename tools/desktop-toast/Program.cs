// 常驻接收后台扫描器的到点事项，显示带完成和关闭动作的 Windows 系统通知。
using System;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.UI.Xaml;
using Microsoft.UI.Dispatching;
using Windows.UI.Notifications;
using Microsoft.Windows.AppNotifications;
using Microsoft.Windows.AppNotifications.Builder;

internal sealed class ToastApp : Application
{
    [STAThread]
    static void Main()
    {
        WinRT.ComWrappersSupport.InitializeComWrappers();
        Start(_ =>
        {
            SynchronizationContext.SetSynchronizationContext(new DispatcherQueueSynchronizationContext(DispatcherQueue.GetForCurrentThread()));
            new ToastApp();
        });
    }

    readonly object outputLock = new();
    readonly AppNotificationManager manager = AppNotificationManager.Default;
    Banner banner;

    void Reply(object value)
    {
        lock (outputLock) Console.WriteLine(JsonSerializer.Serialize(value));
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        var dispatcher = DispatcherQueue.GetForCurrentThread();
        manager.NotificationInvoked += (_, activation) =>
        {
            var values = activation.Arguments;
            if (!values.TryGetValue("action", out var action) || !values.TryGetValue("key", out var key)) return;
            dispatcher.TryEnqueue(() =>
            {
                banner?.Remove(key);
                Reply(new { type = "action", action, key });
            });
        };
        manager.Register();
        Task.Run(() =>
        {
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                try
                {
                    var command = JsonSerializer.Deserialize<ToastCommand>(line);
                    if (command != null && !string.IsNullOrWhiteSpace(command.Key))
                        dispatcher.TryEnqueue(() => Show(command));
                }
                catch (Exception error) { Console.Error.WriteLine(error); }
            }
            dispatcher.TryEnqueue(() => { manager.Unregister(); Exit(); });
        });
    }

    bool CanShowBanner()
    {
        try
        {
            return manager.Setting == AppNotificationSetting.Enabled &&
                ToastNotificationManager.GetDefault().NotificationMode == ToastNotificationMode.Unrestricted;
        }
        catch { return false; }
    }

    void Show(ToastCommand command)
    {
        try
        {
            var custom = CanShowBanner();
            if (custom && banner == null)
            {
                try
                {
                    banner = new Banner(CanShowBanner, async (key, id, action) =>
                    {
                        Reply(new { type = "action", action, key });
                        try { await manager.RemoveByIdAsync(id); }
                        catch (Exception error) { Console.Error.WriteLine(error); }
                    });
                }
                catch (Exception error) { Console.Error.WriteLine(error); custom = false; }
            }
            var complete = new AppNotificationButton(command.CompleteLabel.TrimStart('✓', ' '))
                .SetIcon(new Uri(System.IO.Path.Combine(AppContext.BaseDirectory, "complete.png")))
                .AddArgument("action", "complete").AddArgument("key", command.Key);
            var toast = new AppNotificationBuilder()
                .AddText(command.Title)
                .AddText(command.Body)
                .AddButton(complete)
                .AddButton(new AppNotificationButton(command.DismissLabel.TrimStart('×', ' '))
                    .SetIcon(new Uri(System.IO.Path.Combine(AppContext.BaseDirectory, "dismiss.png")))
                    .AddArgument("action", "dismiss").AddArgument("key", command.Key))
                .BuildNotification();
            toast.SuppressDisplay = custom;
            manager.Show(toast);
            Reply(new { type = "shown", key = command.Key });
            if (custom) banner.Enqueue(command, toast.Id);
        }
        catch (Exception error) { Console.Error.WriteLine(error); }
    }
}

internal sealed record ToastCommand(string Key, string Title, string Body, string CompleteLabel, string DismissLabel);
