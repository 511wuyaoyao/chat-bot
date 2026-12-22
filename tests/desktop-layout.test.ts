/** 验证网页任务栏底部避让计算，不更改宿主窗口与 DPI。 */
import assert from "node:assert/strict";
import test from "node:test";
import { desktopBottomInset, normalizeDesktopBottomExtra } from "../src/debug-panel/frontend/desktop-layout";

test("额外留白读回时兼容旧偏好并收敛到有效范围", () => {
  assert.equal(normalizeDesktopBottomExtra(undefined), 0);
  assert.equal(normalizeDesktopBottomExtra("120"), 0);
  assert.equal(normalizeDesktopBottomExtra(NaN), 0);
  assert.equal(normalizeDesktopBottomExtra(-1), 0);
  assert.equal(normalizeDesktopBottomExtra(120.4), 120);
  assert.equal(normalizeDesktopBottomExtra(999), 400);
});

test("底部任务栏按网页视口比例避让", () => {
  assert.equal(desktopBottomInset({ height: 1080, availHeight: 1032, availTop: 0, screenY: 0, viewportHeight: 1080 }), 48);
  assert.equal(desktopBottomInset({ height: 1080, availHeight: 1032, availTop: 0, screenY: 0, viewportHeight: 540 }), 24);
});

test("顶部任务栏及负坐标屏幕不重复增加底部空间", () => {
  assert.equal(desktopBottomInset({ height: 1080, availHeight: 1032, availTop: 48, screenY: 0, viewportHeight: 1080 }), 0);
  assert.equal(desktopBottomInset({ height: 1080, availHeight: 1032, availTop: -1032, screenY: -1080, viewportHeight: 1080 }), 0);
  assert.equal(desktopBottomInset({ height: 1080, availHeight: 1032, availTop: -1080, screenY: -1080, viewportHeight: 1080 }), 48);
});

test("完整工作区与不可用屏幕数据不预留空间", () => {
  assert.equal(desktopBottomInset({ height: 1080, availHeight: 1080, availTop: 0, screenY: 0, viewportHeight: 1080 }), 0);
  assert.equal(desktopBottomInset({ height: 1080, availHeight: 0, availTop: 0, screenY: 0, viewportHeight: 1080 }), 0);
  assert.equal(desktopBottomInset({ height: NaN, availHeight: 1032, availTop: 0, screenY: 0, viewportHeight: 1080 }), 0);
});
