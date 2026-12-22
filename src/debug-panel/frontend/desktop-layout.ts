/** 桌面 WebView2 的任务栏底部避让，只收缩网页内容区，不改宿主尺寸。 */

interface DesktopScreenMetrics {
  height: number;
  availHeight: number;
  availTop: number;
  screenY: number;
  viewportHeight: number;
}

export const DESKTOP_BOTTOM_EXTRA_MAX = 400;

export function normalizeDesktopBottomExtra(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.max(0, Math.min(DESKTOP_BOTTOM_EXTRA_MAX, value))) : 0;
}

export function desktopBottomInset(metrics: DesktopScreenMetrics): number {
  const values = Object.values(metrics);
  if (!values.every(Number.isFinite) || metrics.height <= 0 || metrics.availHeight <= 0 || metrics.viewportHeight <= 0) return 0;
  const topInset = Math.max(0, metrics.availTop - metrics.screenY);
  const bottomInset = Math.max(0, metrics.height - metrics.availHeight - topInset);
  return Math.min(bottomInset, metrics.height) * metrics.viewportHeight / metrics.height;
}

export function installDesktopBottomInset(root: HTMLElement, extra = 0): () => void {
  const host = window as Window & { chrome?: { webview?: unknown }; disposeDesktopInset?: () => void };
  host.disposeDesktopInset?.();
  if (!host.chrome?.webview) return () => {};

  let previous = -1;
  const update = () => {
    const automatic = desktopBottomInset({
      height: screen.height,
      availHeight: screen.availHeight,
      availTop: (screen as Screen & { availTop?: number }).availTop ?? window.screenY,
      screenY: window.screenY,
      viewportHeight: window.innerHeight,
    });
    const inset = Math.min(window.innerHeight * 0.75, automatic + normalizeDesktopBottomExtra(extra));
    if (Math.abs(inset - previous) < 0.1) return;
    previous = inset;
    root.style.setProperty("--desktop-bottom-inset", `${inset}px`);
    // 让已打开的锚点弹框也重新测量缩短后的内容区。
    window.dispatchEvent(new Event("resize"));
  };
  window.addEventListener("resize", update);
  window.addEventListener("focus", update);
  const timer = window.setInterval(update, 1000);
  host.disposeDesktopInset = () => {
    window.clearInterval(timer);
    window.removeEventListener("resize", update);
    window.removeEventListener("focus", update);
    root.style.removeProperty("--desktop-bottom-inset");
  };
  update();
  return host.disposeDesktopInset;
}
