/** 根据共享内容区边界安排条目弹窗，展开后的高度也不能进入底部留白。 */
interface PopupBounds { left: number; right: number; top: number; bottom: number }
interface PopupAnchor { left: number; top: number; bottom: number }

export function itemPopupPlacement(anchor: PopupAnchor, bounds: PopupBounds, height: number) {
  const margin = 12;
  const gap = 8;
  const minTop = bounds.top + margin;
  const maxBottom = Math.max(minTop, bounds.bottom - margin);
  const maxTop = Math.max(minTop, maxBottom - Math.max(0, height));
  const width = Math.min(280, Math.max(0, bounds.right - bounds.left - margin * 2));
  return {
    left: Math.max(bounds.left + margin, Math.min(anchor.left, bounds.right - margin - width)),
    top: Math.max(minTop, Math.min(maxTop, anchor.bottom + gap)),
    width,
  };
}
