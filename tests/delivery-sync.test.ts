/**
 * 验证终极提醒同步：窗口生成、与解析器逐字一致、幂等、已完成不回滚、规则变更取消。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { expandOccurrenceRules } from "../src/utils/schedule-parser/output";
import {
  clearDeliverySettingsForTest,
  clearDeliveryStoreForTest,
  getUltimateDeliveries,
  listPendingDeliveries,
  setDeliverySettingsRootForTest,
  setDeliveryStorageRootForTest,
  updateDeliveryStatus,
} from "../src/tools/schedule_tools/delivery/output";
import {
  cancelAllPendingDeliveriesForOwner,
  syncUltimateDeliveriesForOwner,
} from "../src/tools/schedule_tools/delivery/output";
import {
  clearReminderStoreForTest,
  setReminderStorageRootForTest,
} from "../src/tools/schedule_tools/reminder/output";

const USER = "10001";
const NOW = "2026-10-15 12:00";

let root = "";

function useTempRoot(): void {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-delivery-sync-"));
  setDeliveryStorageRootForTest(root);
  setDeliverySettingsRootForTest(root);
  setReminderStorageRootForTest(root);
}

test.afterEach(() => {
  clearDeliveryStoreForTest();
  clearDeliverySettingsForTest();
  clearReminderStoreForTest();
  if (root && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("窗口内按时段生成终极提醒，scheduledAt 与解析器输出逐字一致", () => {
  useTempRoot();
  const timeRules = [{ startAt: "2026-10-01 09:00", endAt: "2026-12-31 09:00", rrule: "FREQ=DAILY" }];

  const result = syncUltimateDeliveriesForOwner(
    USER,
    { ownerType: "task", ownerId: "tsk_1", timeRules },
    { now: NOW, windowDays: 2 }
  );

  const expected = expandOccurrenceRules({
    ownerType: "task",
    ownerId: "tsk_1",
    timeRules,
    rangeStart: "2026-10-13 00:00",
    rangeEnd: "2026-10-17 23:59",
  });
  assert.equal(result.created, expected.occurrences.length);
  assert.equal(result.created, 5);

  const deliveries = getUltimateDeliveries(USER, "2026-10-01", "2026-10-31");
  assert.deepEqual(
    deliveries.map((delivery) => delivery.scheduledAt),
    expected.occurrences.map((occurrence) => occurrence.scheduledAt)
  );
  assert.deepEqual(
    deliveries.map((delivery) => delivery.occurrenceId),
    expected.occurrences.map((occurrence) => occurrence.occurrenceId)
  );
  assert.ok(deliveries.every((delivery) => delivery.status === "未提交"));
  assert.ok(deliveries.every((delivery) => delivery.reminderId.startsWith("rmd_")));
});

test("windowDays 控制窗口大小，二次同步幂等", () => {
  useTempRoot();
  const timeRules = [{ startAt: "2026-01-01 09:00", endAt: "2026-12-31 09:00", rrule: "FREQ=DAILY" }];
  const owner = { ownerType: "task" as const, ownerId: "tsk_1", timeRules };

  const narrow = syncUltimateDeliveriesForOwner(USER, owner, { now: NOW, windowDays: 1 });
  assert.equal(narrow.created, 3);

  const wide = syncUltimateDeliveriesForOwner(USER, owner, { now: NOW, windowDays: 3 });
  assert.equal(wide.created, 4);

  const again = syncUltimateDeliveriesForOwner(USER, owner, { now: NOW, windowDays: 3 });
  assert.equal(again.created, 0);
});

test("已完成的终极提醒不会被下一次同步复活", () => {
  useTempRoot();
  const timeRules = [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }];
  const owner = { ownerType: "task" as const, ownerId: "tsk_1", timeRules };

  syncUltimateDeliveriesForOwner(USER, owner, { now: NOW });
  const id = "dlv_task_tsk_1_2026-10-15_09_00";
  updateDeliveryStatus(USER, id, "已提交", "2026-10-15 09:00");
  updateDeliveryStatus(USER, id, "已完成", "2026-10-15 10:00");

  assert.equal(syncUltimateDeliveriesForOwner(USER, owner, { now: NOW }).created, 0);
  assert.equal(listPendingDeliveries(USER).length, 0);
  const found = getUltimateDeliveries(USER, "2026-10-01", "2026-10-31");
  assert.equal(found.length, 1);
  assert.equal(found[0].status, "已完成");
});

test("规则变更后取消窗口内失效的未提交交付，窗口外的记录不动", () => {
  useTempRoot();
  const ownerId = "tsk_1";
  const initialRules = [{ startAt: "2026-10-10 09:00", endAt: "2026-10-25 09:00", rrule: "FREQ=DAILY" }];
  syncUltimateDeliveriesForOwner(USER, { ownerType: "task", ownerId, timeRules: initialRules }, { now: NOW, windowDays: 30 });

  const oldPending = listPendingDeliveries(USER, { ownerType: "task", ownerId });
  assert.equal(oldPending.length, 16);
  // 手工造一条窗口外（8 月）的未提交记录，验证不会被取消
  const outsideId = "dlv_task_tsk_1_2026-08-01_09_00";
  fs.mkdirSync(path.join(root, USER, "schedule", "delivery"), { recursive: true });
  const pendingPath = path.join(root, USER, "schedule", "delivery", "pending.json");
  const file = JSON.parse(fs.readFileSync(pendingPath, "utf-8")) as { schemaVersion: number; deliveries: unknown[] };
  file.deliveries.push({
    id: outsideId,
    reminderId: "rmd_tsk_1",
    ownerType: "task",
    ownerId,
    occurrenceId: `task:${ownerId}:2026-08-01 09:00`,
    scheduledAt: "2026-08-01 09:00",
    deliveryType: "终极提醒",
    status: "未提交",
    createdAt: "2026-08-01 08:00",
    updatedAt: "2026-08-01 08:00",
  });
  file.deliveries.sort((left, right) => {
    const a = left as { scheduledAt: string; id: string };
    const b = right as { scheduledAt: string; id: string };
    return a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id);
  });
  fs.writeFileSync(pendingPath, `${JSON.stringify(file, null, 2)}\n`, "utf-8");

  const narrowed = [{ startAt: "2026-10-14 09:00", endAt: "2026-10-25 09:00", rrule: "FREQ=DAILY" }];
  const result = syncUltimateDeliveriesForOwner(
    USER,
    { ownerType: "task", ownerId, timeRules: narrowed },
    { now: NOW, windowDays: 30, cancelStale: true }
  );

  // 10-10 ~ 10-13 的四条在窗口内且已失效，被取消；8-01 在窗口外，保留
  assert.equal(result.cancelled, 4);
  const remaining = listPendingDeliveries(USER, { ownerType: "task", ownerId });
  assert.ok(remaining.every((delivery) => {
    const key = delivery.scheduledAt.slice(0, 10);
    return key < "2026-10-10" || key >= "2026-10-14";
  }));
  assert.ok(remaining.some((delivery) => delivery.id === outsideId));
});

test("cancelAllPendingDeliveriesForOwner 取消全部未结束交付", () => {
  useTempRoot();
  const timeRules = [
    { startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" },
    { startAt: "2026-10-16 09:00", endAt: "2026-10-16 09:00" },
  ];
  syncUltimateDeliveriesForOwner(USER, { ownerType: "task", ownerId: "tsk_1", timeRules }, { now: NOW });

  const cancelled = cancelAllPendingDeliveriesForOwner(USER, "task", "tsk_1");
  assert.equal(cancelled, 2);
  assert.equal(listPendingDeliveries(USER).length, 0);
  // 已取消的允许在宿主恢复后重新生成
  const recreated = syncUltimateDeliveriesForOwner(USER, { ownerType: "task", ownerId: "tsk_1", timeRules }, { now: NOW });
  assert.equal(recreated.created, 2);
  assert.ok(listPendingDeliveries(USER).every((delivery) => delivery.status === "未提交"));
});
