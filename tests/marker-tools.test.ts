/**
 * 验证 Marker 工具的增删改查：无状态语义、局部更新、清空可选字段、整体替换规则与 not found。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import "../src/tools";
import { toolRegistry } from "../src/agent/tool-registry";
import {
  clearMarkerStoreForTest,
  setMarkerStorageRootForTest,
} from "../src/tools/schedule_tools/marker/output";

const USER = "10001";
let root = "";

function useTempRoot(): void {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-marker-tools-"));
  setMarkerStorageRootForTest(root);
}

async function run(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return (await toolRegistry.execute(name, args, USER)) as Record<string, unknown>;
}

test.afterEach(() => {
  clearMarkerStoreForTest();
  if (root && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("create_marker 创建客观事实并支持读取", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-17T12:00:00+08:00") });
  useTempRoot();
  const created = await run("create_marker", {
    title: "《沙丘 3》上映",
    timeRules: [{ startAt: "2026-12-18", endAt: "2026-12-18" }],
  });
  assert.equal(created.success, true);
  const marker = created.marker as { id: string; createdAt: string };
  assert.match(marker.id, /^mkr_/);
  assert.equal(marker.createdAt.length >= 16, true);

  const listed = await run("get_markers", {});
  assert.equal(listed.success, true);
  const markers = listed.markers as Array<Record<string, unknown>>;
  assert.equal(markers.length, 1);
  assert.equal(markers[0].title, "《沙丘 3》上映");
  // Marker 永远没有 status 和 durationMinutes
  assert.equal("status" in markers[0], false);
  assert.equal("durationMinutes" in (markers[0].timeRules as Array<Record<string, unknown>>)[0], false);
});

test("update_marker 局部更新、清空字段并整体替换规则", async () => {
  useTempRoot();
  const created = await run("create_marker", {
    title: "妈妈生日",
    description: "别忘了买蛋糕",
    urgency: "优先",
    timeRules: [{ startAt: "2026-05-20", endAt: "2026-05-20" }],
  });
  const markerId = (created.marker as { id: string }).id;

  const updated = await run("update_marker", {
    markerId,
    description: null,
    timeRules: [{ startAt: "2026-05-20", endAt: "2030-05-20", rrule: "FREQ=YEARLY" }],
  });
  assert.equal(updated.success, true);
  const marker = updated.marker as {
    description?: string;
    urgency: string;
    timeRules: Array<{ rrule?: string }>;
  };
  assert.equal(marker.description, undefined);
  assert.equal(marker.urgency, "优先");
  assert.equal(marker.timeRules[0].rrule, "FREQ=YEARLY");
});

test("update_marker 拒绝空修改与不存在的 ID", async () => {
  useTempRoot();
  const created = await run("create_marker", {
    title: "纪念日",
    timeRules: [{ startAt: "2026-06-01", endAt: "2026-06-01" }],
  });
  const markerId = (created.marker as { id: string }).id;

  const noChanges = await run("update_marker", { markerId });
  assert.equal(noChanges.success, false);
  assert.match(String(noChanges.error), /至少需要提供一个可修改字段/);

  const missing = await run("update_marker", { markerId: "mkr_missing", title: "改名" });
  assert.equal(missing.success, false);
  assert.match(String(missing.error), /找不到标记 mkr_missing/);
});

test("delete_marker 物理删除并回显 ID", async () => {
  useTempRoot();
  const created = await run("create_marker", {
    title: "比赛日",
    timeRules: [{ startAt: "2026-07-01", endAt: "2026-07-01" }],
  });
  const markerId = (created.marker as { id: string }).id;

  const removed = await run("delete_marker", { markerId });
  assert.equal(removed.success, true);
  assert.equal(removed.markerId, markerId);
  assert.equal(((await run("get_markers", {})).markers as unknown[]).length, 0);

  const again = await run("delete_marker", { markerId });
  assert.equal(again.success, false);
  assert.match(String(again.error), /找不到标记/);
});

test("create_marker 与 update_marker 的 usageGuide 覆盖关键约束", () => {
  const guides = toolRegistry.getUsageGuides();
  const createGuide = guides.find((guide) => guide.startsWith("create_marker 日期标记规则说明"));
  assert.ok(createGuide);
  assert.match(createGuide, /不需要用户完成，也没有完成状态/);
  assert.match(createGuide, /FREQ=YEARLY/);

  const updateGuide = guides.find((guide) => guide.startsWith("update_marker 日期标记修改说明"));
  assert.ok(updateGuide);
  assert.match(updateGuide, /永远没有 status 和 durationMinutes/);
  assert.match(updateGuide, /excludeDates/);
});
