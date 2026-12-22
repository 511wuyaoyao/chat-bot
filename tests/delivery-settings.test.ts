/**
 * 验证交付设置（生成窗口、扫描间隔）的默认值、校验、持久化与读时收敛。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_DELIVERY_SETTINGS,
  DeliverySettingsError,
  clearDeliverySettingsForTest,
  readDeliverySettings,
  setDeliverySettingsRootForTest,
  updateDeliverySettings,
} from "../src/tools/schedule_tools/delivery/output";
import { getScheduleSettings, patchScheduleSettings } from "../src/debug-panel/backend/schedule-settings";

let root = "";

function useTempRoot(): string {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-delivery-settings-"));
  setDeliverySettingsRootForTest(root);
  return root;
}

function settingsPath(): string {
  return path.join(root, "delivery-settings.json");
}

test.afterEach(() => {
  clearDeliverySettingsForTest();
  if (root && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("文件缺失时返回默认设置", () => {
  useTempRoot();
  assert.deepEqual(readDeliverySettings(), DEFAULT_DELIVERY_SETTINGS);
  assert.equal(DEFAULT_DELIVERY_SETTINGS.deliveryWindowDays, 30);
  assert.equal(DEFAULT_DELIVERY_SETTINGS.scanIntervalSeconds, 60);
});

test("更新设置会持久化，并支持局部更新", () => {
  useTempRoot();
  const updated = updateDeliverySettings({ deliveryWindowDays: 7 });
  assert.equal(updated.deliveryWindowDays, 7);
  assert.equal(updated.scanIntervalSeconds, 60);

  const stored = JSON.parse(fs.readFileSync(settingsPath(), "utf-8")) as {
    schemaVersion: number;
    deliveryWindowDays: number;
    scanIntervalSeconds: number;
  };
  assert.equal(stored.schemaVersion, 1);
  assert.equal(stored.deliveryWindowDays, 7);

  const second = updateDeliverySettings({ scanIntervalSeconds: 15 });
  assert.equal(second.deliveryWindowDays, 7);
  assert.equal(second.scanIntervalSeconds, 15);
  assert.deepEqual(readDeliverySettings(), { deliveryWindowDays: 7, scanIntervalSeconds: 15, calendarDebounceMinutes: 5 });
  assert.equal(patchScheduleSettings({ calendarDebounceMinutes: 2 }).settings?.calendarDebounceMinutes, 2);
  assert.equal(patchScheduleSettings({ calendarDebounceMinutes: 0 }).success, false);
});

test("越界与非法取值被拒绝且不写入", () => {
  useTempRoot();
  for (const value of [0, 366, 1.5, "abc", null]) {
    assert.throws(
      () => updateDeliverySettings({ deliveryWindowDays: value }),
      (error: unknown) => error instanceof DeliverySettingsError && error.code === "invalid_window",
      String(value)
    );
  }
  assert.throws(
    () => updateDeliverySettings({ scanIntervalSeconds: 5 }),
    (error: unknown) => error instanceof DeliverySettingsError && error.code === "invalid_scan_interval"
  );
  assert.equal(fs.existsSync(settingsPath()), false);
});

test("字符串数字被接受，读取时对越界值做区间收敛", () => {
  useTempRoot();
  assert.equal(updateDeliverySettings({ deliveryWindowDays: "14" }).deliveryWindowDays, 14);

  fs.writeFileSync(
    settingsPath(),
    `${JSON.stringify({ schemaVersion: 1, deliveryWindowDays: 9999, scanIntervalSeconds: 0 })}\n`,
    "utf-8"
  );
  assert.deepEqual(readDeliverySettings(), { deliveryWindowDays: 365, scanIntervalSeconds: 10, calendarDebounceMinutes: 5 });
});

test("损坏文件回退默认值且不抛错", () => {
  useTempRoot();
  fs.writeFileSync(settingsPath(), "{ not json", "utf-8");
  assert.deepEqual(readDeliverySettings(), DEFAULT_DELIVERY_SETTINGS);
});

test("接口层返回中文错误字段", () => {
  useTempRoot();
  assert.deepEqual(getScheduleSettings(), DEFAULT_DELIVERY_SETTINGS);

  const ok = patchScheduleSettings({ deliveryWindowDays: 45 });
  assert.equal(ok.success, true);
  assert.equal(ok.settings?.deliveryWindowDays, 45);

  const bad = patchScheduleSettings({ deliveryWindowDays: 0 });
  assert.equal(bad.success, false);
  assert.match(String(bad.errors?.deliveryWindowDays), /生成窗口必须是 1-365 之间的整数/);

  const badInterval = patchScheduleSettings({ scanIntervalSeconds: 99999 });
  assert.equal(badInterval.success, false);
  assert.match(String(badInterval.errors?.scanIntervalSeconds), /扫描间隔必须是 10-3600 之间的整数/);
});
