/**
 * 验证 Delivery 存储的排序不变量、确定性 ID、幂等生成、范围查询、状态迁移与按月归档。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  DeliveryStoreError,
  buildDeliveryId,
  cancelDeliveries,
  clearDeliveryStoreForTest,
  createDeliveries,
  getDeliveries,
  getUltimateDeliveries,
  listPendingDeliveries,
  reconcileOverdueDeliveries,
  setDeliveryStorageRootForTest,
  updateDeliveryStatus,
} from "../src/tools/schedule_tools/delivery/output";
import type { ReminderDelivery } from "../src/tools/schedule_tools/delivery/output";

const USER = "10001";
const CREATED_AT = "2026-10-01 08:00";

let root = "";

function useTempRoot(): string {
  const base = path.resolve(process.cwd(), "tests", ".tmp-delivery-store");
  fs.mkdirSync(base, { recursive: true });
  root = fs.mkdtempSync(path.join(base, "case-"));
  setDeliveryStorageRootForTest(root);
  return root;
}

function pendingPath(): string {
  return path.join(root, USER, "schedule", "delivery", "pending.json");
}

function historyPath(monthKey: string): string {
  return path.join(root, USER, "schedule", "delivery", "history", `${monthKey}.json`);
}

function readPendingFile(): { schemaVersion: number; deliveries: ReminderDelivery[] } {
  return JSON.parse(fs.readFileSync(pendingPath(), "utf-8")) as {
    schemaVersion: number;
    deliveries: ReminderDelivery[];
  };
}

function deliveryInput(overrides: {
  ownerId?: string;
  scheduledAt?: string;
  ownerType?: "event" | "task";
  deliveryType?: "终极提醒" | "普通提醒";
} = {}) {
  const ownerId = overrides.ownerId ?? "tsk_1";
  const scheduledAt = overrides.scheduledAt ?? "2026-10-15 09:00";
  const ownerType = overrides.ownerType ?? "task";
  return {
    ownerType,
    ownerId,
    reminderId: `rmd_${ownerId}`,
    occurrenceId: `${ownerType}:${ownerId}:${scheduledAt}`,
    scheduledAt,
    deliveryType: overrides.deliveryType ?? "终极提醒",
  };
}

test.afterEach(() => {
  clearDeliveryStoreForTest();
  if (root && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("createDeliveries 写入 pending.json 且字段完整", () => {
  useTempRoot();
  const created = createDeliveries(USER, [deliveryInput()], CREATED_AT);

  assert.equal(created.length, 1);
  const delivery = created[0];
  assert.equal(delivery.id, "dlv_task_tsk_1_2026-10-15_09_00");
  assert.equal(delivery.status, "未提交");
  assert.equal(delivery.deliveryType, "终极提醒");
  assert.equal(delivery.reminderId, "rmd_tsk_1");
  assert.equal(delivery.occurrenceId, "task:tsk_1:2026-10-15 09:00");
  assert.equal(delivery.createdAt, CREATED_AT);
  assert.equal(delivery.updatedAt, CREATED_AT);
  assert.equal(delivery.submittedAt, undefined);

  const file = readPendingFile();
  assert.equal(file.schemaVersion, 1);
  assert.equal(file.deliveries.length, 1);
});

test("确定性 ID 对 date-only occurrence 同样稳定", () => {
  useTempRoot();
  const created = createDeliveries(USER, [deliveryInput({ scheduledAt: "2026-10-15" })], CREATED_AT);
  assert.equal(created[0].id, "dlv_task_tsk_1_2026-10-15");
  assert.equal(buildDeliveryId("event:evt_9:2026-01-02 03:04"), "dlv_event_evt_9_2026-01-02_03_04");
});

test("乱序创建后文件按 (scheduledAt, id) 升序，date-only 排在当天带时间项之前", () => {
  useTempRoot();
  createDeliveries(
    USER,
    [
      deliveryInput({ ownerId: "tsk_c", scheduledAt: "2026-10-20 10:00" }),
      deliveryInput({ ownerId: "tsk_a", scheduledAt: "2026-10-15 12:00" }),
      deliveryInput({ ownerId: "tsk_b", scheduledAt: "2026-10-15" }),
      deliveryInput({ ownerId: "tsk_d", scheduledAt: "2026-10-15 09:00" }),
    ],
    CREATED_AT
  );

  const file = readPendingFile();
  assert.deepEqual(
    file.deliveries.map((delivery) => delivery.scheduledAt),
    ["2026-10-15", "2026-10-15 09:00", "2026-10-15 12:00", "2026-10-20 10:00"]
  );
});

test("同一 occurrence 重复生成不再新增", () => {
  useTempRoot();
  assert.equal(createDeliveries(USER, [deliveryInput()], CREATED_AT).length, 1);
  assert.equal(createDeliveries(USER, [deliveryInput()], CREATED_AT).length, 0);
  assert.equal(readPendingFile().deliveries.length, 1);
});

test("getUltimateDeliveries 含边界、跨月，并过滤普通提醒", () => {
  useTempRoot();
  createDeliveries(
    USER,
    [
      deliveryInput({ ownerId: "tsk_a", scheduledAt: "2026-09-30" }),
      deliveryInput({ ownerId: "tsk_b", scheduledAt: "2026-10-01 09:00" }),
      deliveryInput({ ownerId: "tsk_c", scheduledAt: "2026-10-31 09:00" }),
      deliveryInput({ ownerId: "tsk_d", scheduledAt: "2026-11-01 09:00" }),
      deliveryInput({ ownerId: "tsk_e", scheduledAt: "2026-10-15 09:00", deliveryType: "普通提醒" }),
    ],
    CREATED_AT
  );

  const inRange = getUltimateDeliveries(USER, "2026-10-01", "2026-10-31");
  assert.deepEqual(
    inRange.map((delivery) => delivery.scheduledAt),
    ["2026-10-01 09:00", "2026-10-31 09:00"]
  );
  assert.ok(inRange.every((delivery) => delivery.deliveryType === "终极提醒"));

  const spanning = getDeliveries(USER, "2026-09-01", "2026-11-30");
  assert.equal(spanning.length, 5);
});

test("状态迁移：未提交 → 已提交 → 已完成并归档到 scheduledAt 月份", () => {
  useTempRoot();
  createDeliveries(USER, [deliveryInput({ scheduledAt: "2026-09-30 09:00" })], CREATED_AT);
  const id = "dlv_task_tsk_1_2026-09-30_09_00";

  const submitted = updateDeliveryStatus(USER, id, "已提交", "2026-09-30 09:00");
  assert.equal(submitted.status, "已提交");
  assert.equal(submitted.submittedAt, "2026-09-30 09:00");
  assert.equal(readPendingFile().deliveries.length, 1);

  // 10 月才完成，但必须归档到 9 月文件
  const completed = updateDeliveryStatus(USER, id, "已完成", "2026-10-02 10:00");
  assert.equal(completed.status, "已完成");
  assert.equal(completed.completedAt, "2026-10-02 10:00");
  assert.equal(readPendingFile().deliveries.length, 0);
  assert.ok(fs.existsSync(historyPath("2026-09")));
  const history = JSON.parse(fs.readFileSync(historyPath("2026-09"), "utf-8")) as {
    deliveries: ReminderDelivery[];
  };
  assert.equal(history.deliveries.length, 1);
  assert.equal(history.deliveries[0].status, "已完成");
  assert.equal(fs.existsSync(historyPath("2026-10")), false);

  // 归档后仍能按原范围查到
  const found = getUltimateDeliveries(USER, "2026-09-01", "2026-09-30");
  assert.equal(found.length, 1);
  assert.equal(found[0].status, "已完成");
});

test("非法迁移被拒绝，终态不可再迁移", () => {
  useTempRoot();
  createDeliveries(USER, [deliveryInput()], CREATED_AT);
  const id = "dlv_task_tsk_1_2026-10-15_09_00";

  assert.throws(
    () => updateDeliveryStatus(USER, id, "已完成", CREATED_AT),
    (error: unknown) => error instanceof DeliveryStoreError && error.code === "invalid_transition"
  );

  updateDeliveryStatus(USER, id, "已提交", "2026-10-15 09:00");
  assert.throws(
    () => updateDeliveryStatus(USER, id, "已提交", "2026-10-15 09:05"),
    (error: unknown) => error instanceof DeliveryStoreError && error.code === "invalid_transition"
  );
  updateDeliveryStatus(USER, id, "已完成", "2026-10-15 10:00");
  assert.throws(
    () => updateDeliveryStatus(USER, id, "已提交", "2026-10-15 11:00"),
    (error: unknown) => error instanceof DeliveryStoreError && error.code === "delivery_already_finished"
  );
});

test("未提交/已提交都可以取消并归档", () => {
  useTempRoot();
  createDeliveries(
    USER,
    [
      deliveryInput({ ownerId: "tsk_a", scheduledAt: "2026-10-15 09:00" }),
      deliveryInput({ ownerId: "tsk_b", scheduledAt: "2026-10-16 09:00" }),
    ],
    CREATED_AT
  );
  updateDeliveryStatus(USER, "dlv_task_tsk_b_2026-10-16_09_00", "已提交", "2026-10-16 09:00");

  const cancelled = cancelDeliveries(
    USER,
    ["dlv_task_tsk_a_2026-10-15_09_00", "dlv_task_tsk_b_2026-10-16_09_00", "dlv_task_missing"],
    "2026-10-20 12:00"
  );
  assert.equal(cancelled.length, 2);
  assert.ok(cancelled.every((delivery) => delivery.status === "已取消"));
  assert.equal(readPendingFile().deliveries.length, 0);
  assert.ok(fs.existsSync(historyPath("2026-10")));
});

test("reconcileOverdueDeliveries 按实例结束结果推进并纠正过早提交", () => {
  useTempRoot();
  createDeliveries(
    USER,
    [
      deliveryInput({ ownerId: "tsk_a", scheduledAt: "2026-10-15 09:00" }),
      deliveryInput({ ownerId: "tsk_b", scheduledAt: "2026-10-15 10:00" }),
      deliveryInput({ ownerId: "tsk_c", scheduledAt: "2026-10-15 11:00", deliveryType: "普通提醒" }),
      deliveryInput({ ownerId: "tsk_d", scheduledAt: "2026-10-16 09:00" }),
    ],
    CREATED_AT
  );

  const first = reconcileOverdueDeliveries(USER, new Map([
    ["dlv_task_tsk_a_2026-10-15_09_00", true],
    ["dlv_task_tsk_b_2026-10-15_10_00", false],
    ["dlv_task_tsk_c_2026-10-15_11_00", true],
    ["dlv_task_tsk_d_2026-10-16_09_00", false],
  ]), "2026-10-15 09:30");
  assert.deepEqual(first, { promoted: 1, deferred: 0 });
  updateDeliveryStatus(USER, "dlv_task_tsk_b_2026-10-15_10_00", "已提交", "2026-10-15 09:30");
  const corrected = reconcileOverdueDeliveries(USER, new Map([
    ["dlv_task_tsk_a_2026-10-15_09_00", true],
    ["dlv_task_tsk_b_2026-10-15_10_00", false],
  ]), "2026-10-15 09:31");
  assert.deepEqual(corrected, { promoted: 0, deferred: 1 });
  const pending = listPendingDeliveries(USER);
  assert.equal(pending.find((delivery) => delivery.id === "dlv_task_tsk_b_2026-10-15_10_00")?.submittedAt, undefined);
  assert.equal(pending.find((delivery) => delivery.id === "dlv_task_tsk_c_2026-10-15_11_00")?.status, "未提交");
  assert.equal(pending.find((delivery) => delivery.id === "dlv_task_tsk_d_2026-10-16_09_00")?.status, "未提交");
  assert.deepEqual(reconcileOverdueDeliveries(USER, new Map([
    ["dlv_task_tsk_a_2026-10-15_09_00", true],
    ["dlv_task_tsk_b_2026-10-15_10_00", true],
  ]), "2026-10-15 10:01"), { promoted: 1, deferred: 0 });
});

test("已归档记录不会被重新生成（幂等去重覆盖 history）", () => {
  useTempRoot();
  const input = deliveryInput({ scheduledAt: "2026-10-15 09:00" });
  createDeliveries(USER, [input], CREATED_AT);
  updateDeliveryStatus(USER, "dlv_task_tsk_1_2026-10-15_09_00", "已提交", "2026-10-15 09:00");
  updateDeliveryStatus(USER, "dlv_task_tsk_1_2026-10-15_09_00", "已完成", "2026-10-15 10:00");

  assert.equal(createDeliveries(USER, [input], CREATED_AT).length, 0);
  assert.equal(readPendingFile().deliveries.length, 0);
  // 也不会把已归档状态复活成未提交
  const found = getUltimateDeliveries(USER, "2026-10-01", "2026-10-31");
  assert.equal(found.length, 1);
  assert.equal(found[0].status, "已完成");
});

test("归档双份（崩溃残留）读取时按 id 去重，以已归档记录为准", () => {
  useTempRoot();
  const input = deliveryInput({ scheduledAt: "2026-10-15 09:00" });
  const id = buildDeliveryId(input.occurrenceId);
  const stale: ReminderDelivery = {
    id,
    reminderId: input.reminderId,
    ownerType: "task",
    ownerId: input.ownerId,
    occurrenceId: input.occurrenceId,
    scheduledAt: input.scheduledAt,
    deliveryType: "终极提醒",
    status: "未提交",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
  const finished: ReminderDelivery = {
    ...stale,
    status: "已完成",
    submittedAt: "2026-10-15 09:00",
    completedAt: "2026-10-15 10:00",
  };

  fs.mkdirSync(path.dirname(pendingPath()), { recursive: true });
  fs.mkdirSync(path.dirname(historyPath("2026-10")), { recursive: true });
  fs.writeFileSync(pendingPath(), `${JSON.stringify({ schemaVersion: 1, deliveries: [stale] }, null, 2)}\n`, "utf-8");
  fs.writeFileSync(historyPath("2026-10"), `${JSON.stringify({ schemaVersion: 1, deliveries: [finished] }, null, 2)}\n`, "utf-8");

  const found = getUltimateDeliveries(USER, "2026-10-01", "2026-10-31");
  assert.equal(found.length, 1);
  assert.equal(found[0].status, "已完成");
});

test("手工改乱的存储只在内存中重排，仍然可读可查", () => {
  useTempRoot();
  const outOfOrder = [
    { ...deliveryInput({ ownerId: "tsk_b", scheduledAt: "2026-10-16 09:00" }), id: "dlv_b", createdAt: CREATED_AT, updatedAt: CREATED_AT, status: "未提交" },
    { ...deliveryInput({ ownerId: "tsk_a", scheduledAt: "2026-10-15 09:00" }), id: "dlv_a", createdAt: CREATED_AT, updatedAt: CREATED_AT, status: "未提交" },
  ];
  fs.mkdirSync(path.dirname(pendingPath()), { recursive: true });
  fs.writeFileSync(pendingPath(), `${JSON.stringify({ schemaVersion: 1, deliveries: outOfOrder }, null, 2)}\n`, "utf-8");

  const found = getUltimateDeliveries(USER, "2026-10-01", "2026-10-31");
  assert.deepEqual(found.map((delivery) => delivery.id), ["dlv_a", "dlv_b"]);
  // 不回写：磁盘上仍保持原顺序
  assert.deepEqual(readPendingFile().deliveries.map((delivery) => delivery.id), ["dlv_b", "dlv_a"]);
});

test("损坏文件返回 read_failed 且不覆盖原文件", () => {
  useTempRoot();
  fs.mkdirSync(path.dirname(pendingPath()), { recursive: true });
  fs.writeFileSync(pendingPath(), "{ not json", "utf-8");

  assert.throws(
    () => getUltimateDeliveries(USER, "2026-10-01", "2026-10-31"),
    (error: unknown) => error instanceof DeliveryStoreError && error.code === "read_failed"
  );
  assert.equal(fs.readFileSync(pendingPath(), "utf-8"), "{ not json");
});

test("非法范围与非法用户被拒绝", () => {
  useTempRoot();
  assert.throws(
    () => getUltimateDeliveries(USER, "2026-10-31", "2026-10-01"),
    (error: unknown) => error instanceof DeliveryStoreError && error.code === "invalid_range"
  );
  assert.throws(
    () => getUltimateDeliveries(USER, "2026/10/01", "2026-10-31"),
    (error: unknown) => error instanceof DeliveryStoreError && error.code === "invalid_range"
  );
  assert.throws(
    () => createDeliveries("bad/user", [deliveryInput()], CREATED_AT),
    (error: unknown) => error instanceof DeliveryStoreError && error.code === "invalid_user_id"
  );
});

test("非法创建输入被拒绝", () => {
  useTempRoot();
  assert.throws(
    () => createDeliveries(USER, [{ ...deliveryInput(), scheduledAt: "2026/10/15" }], CREATED_AT),
    (error: unknown) => error instanceof DeliveryStoreError && error.code === "invalid_scheduled_at"
  );
  assert.throws(
    () => createDeliveries(USER, [{ ...deliveryInput(), ownerType: "marker" }], CREATED_AT),
    (error: unknown) => error instanceof DeliveryStoreError && error.code === "invalid_owner_type"
  );
});
