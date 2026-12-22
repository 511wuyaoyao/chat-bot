/** 验证条目弹窗按实际高度平移，不缩短高度或增加内部滚动条。 */
import assert from "node:assert/strict";
import test from "node:test";
import { itemPopupPlacement } from "../src/debug-panel/frontend/views/home/popup-placement";

test("空间足够时保持锚点下方自然位置", () => {
  const result = itemPopupPlacement({ left: 200, top: 600, bottom: 620 }, { left: 0, right: 1920, top: 0, bottom: 912 }, 200);
  assert.equal(result.top, 628);
  assert.equal("maxHeight" in result, false);
});

test("底部空间不足时按完整高度整体上移", () => {
  const result = itemPopupPlacement({ left: 1800, top: 780, bottom: 800 }, { left: 0, right: 1920, top: 0, bottom: 912 }, 300);
  assert.equal(result.top, 600);
  assert.equal(result.top + 300, 900);
  assert.equal(result.left + result.width, 1908);
});

test("原锚点落到新留白中时仍把弹框放在边界以内", () => {
  const result = itemPopupPlacement({ left: 20, top: 1000, bottom: 1020 }, { left: 0, right: 390, top: 0, bottom: 632 }, 200);
  assert.equal(result.top, 420);
});

test("顶部越界时整体下移到边距", () => {
  const result = itemPopupPlacement({ left: 20, top: -60, bottom: -40 }, { left: 0, right: 390, top: 0, bottom: 632 }, 200);
  assert.equal(result.top, 12);
});
