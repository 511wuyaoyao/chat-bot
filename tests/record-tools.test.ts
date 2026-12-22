/**
 * 验证 Record 工具的持久化、来源约束、时间精度与完整生命周期。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import "../src/tools";
import { toolRegistry } from "../src/agent/tool-registry";
import { getMainTools } from "../src/agent/agents/main-agent/output";
import { getExecTools } from "../src/agent/agents/exec-agent/output";
import { clearRecordStorageRootForTest, setRecordStorageRootForTest } from "../src/tools/schedule_tools/output";
import { buildPromptExec, buildPromptMain } from "../src/prompt/output";
import { TOOL_PROGRESS_MESSAGES } from "../src/messages";

const USER = "10001";
let root = "";

function useTempRoot(): void {
  const temporaryParent = path.resolve(process.cwd(), "tests", ".tmp");
  fs.mkdirSync(temporaryParent, { recursive: true });
  root = fs.mkdtempSync(path.join(temporaryParent, "record-tools-"));
  setRecordStorageRootForTest(root);
}

async function run(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return await toolRegistry.execute(name, args, USER) as Record<string, unknown>;
}

test.afterEach(() => {
  clearRecordStorageRootForTest();
  const temporaryParent = path.resolve(process.cwd(), "tests", ".tmp");
  if (root && path.dirname(path.resolve(root)) === temporaryParent && fs.existsSync(root)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
  root = "";
});

test("主 Agent 与执行 Agent 都能调用四个时段记录工具", () => {
  const names = ["create_record", "get_records", "update_record", "delete_record"];
  for (const tools of [getMainTools(), getExecTools()]) {
    for (const name of names) assert.ok(tools.some((tool) => tool.function.name === name));
    const create = tools.find((tool) => tool.function.name === "create_record");
    assert.ok(create);
    assert.deepEqual(create.function.parameters?.required, ["activity", "category", "occurredOn", "startAt", "endAt", "origin", "evidence"]);
  }
});

test("所有工具都有正在执行的进度文案，提示词包含主动记录与电影时间反推", () => {
  const names = toolRegistry.getDefinitions().map((tool) => tool.function.name).concat("delegate");
  for (const name of names) assert.match(TOOL_PROGRESS_MESSAGES[name] ?? "", /^正在.+/);
  for (const prompt of [buildPromptMain(getMainTools()), buildPromptExec(getExecTools())]) {
    assert.match(prompt, /事项组（Event、Task）承载用户的目标/);
    assert.match(prompt, /标记组（Record、Reminder）本身没有独立的完成目标/);
    assert.match(prompt, /睡眠和正式运动可同步为 Record/);
    assert.doesNotMatch(prompt, /life_record|LifeRecord/i);
  }
  assert.match(buildPromptMain(getMainTools()), /用户不必明确要求记录/);
  assert.match(buildPromptMain(getMainTools()), /结束时刻减片长反推开始时刻/);
  assert.match(buildPromptExec(getExecTools()), /无需等待用户明确说“记录”/);
});

test("推断记录先待确认，用户确认后可更新并按来源与日期读取", async () => {
  useTempRoot();
  const created = await run("create_record", {
    activity: "看电影",
    category: "other",
    occurredOn: "2026-10-15",
    startAt: "2026-10-15 20:00",
    endAt: "2026-10-15 21:00",
    timeAccuracy: "approximate",
    origin: "agent_inferred",
    evidence: "用户说‘片尾字幕出来时已经快十点了’",
    sourceRef: "msg_123",
  });
  assert.equal(created.success, true);
  const record = created.record as Record<string, unknown>;
  assert.match(record.id as string, /^rec_/);
  assert.equal(record.verificationStatus, "unverified");
  assert.equal(record.category, "other");
  assert.equal(record.endAt, "2026-10-15 21:00");
  const filePath = path.join(root, USER, "schedule", "life_record", "records.json");
  assert.equal(fs.existsSync(filePath), true);

  const invalid = await run("create_record", {
    activity: "睡觉", category: "sleep", occurredOn: "2026-10-15", origin: "agent_inferred",
    startAt: "2026-10-15 22:00", endAt: "2026-10-15 23:00",
    evidence: "用户没有回消息", verificationStatus: "confirmed",
  });
  assert.equal(invalid.success, false);

  const updated = await run("update_record", {
    recordId: record.id,
    verificationStatus: "confirmed",
    endAt: "2026-10-15 22:00",
  });
  assert.equal(updated.success, true);
  assert.equal((updated.record as Record<string, unknown>).verificationStatus, "confirmed");

  const listed = await run("get_records", {
    fromDate: "2026-10-15", toDate: "2026-10-15", category: "other", origin: "agent_inferred", verificationStatus: "confirmed",
  });
  assert.equal(listed.success, true);
  assert.equal((listed.records as unknown[]).length, 1);
  assert.equal(((await run("get_records", { category: "sleep" })).records as unknown[]).length, 0);
  assert.equal((await run("get_records", { category: "invalid" })).success, false);

  const recategorized = await run("update_record", { recordId: record.id, category: "exercise" });
  assert.equal((recategorized.record as Record<string, unknown>).category, "exercise");
  assert.equal(((await run("get_records", { category: "exercise" })).records as unknown[]).length, 1);

  const removed = await run("delete_record", { recordId: record.id });
  assert.equal(removed.success, true);
  assert.equal(((await run("get_records", {})).records as unknown[]).length, 0);
});

test("设备观测默认已确认，疑点可显式待确认，AI 推断仍不能直接确认", async () => {
  useTempRoot();
  const base = {
    activity: "运动", category: "exercise", occurredOn: "2026-10-15", startAt: "2026-10-15 10:00",
    endAt: "2026-10-15 10:30", origin: "device_observed", evidence: "手环运动记录",
  };
  const observed = await run("create_record", base);
  assert.equal(observed.success, true);
  assert.equal((observed.record as Record<string, unknown>).verificationStatus, "confirmed");
  const uncertain = await run("create_record", { ...base, verificationStatus: "unverified" });
  assert.equal(uncertain.success, true);
  assert.equal((uncertain.record as Record<string, unknown>).verificationStatus, "unverified");
  const inferred = await run("create_record", {
    ...base, origin: "agent_inferred", verificationStatus: "confirmed",
  });
  assert.equal(inferred.success, false);
});

test("拒绝无依据、无效日期和与时间精度冲突的输入", async () => {
  useTempRoot();
  const base = { activity: "运动", category: "exercise", occurredOn: "2026-10-15", origin: "device_observed" };
  assert.equal((await run("create_record", base)).success, false);
  assert.equal((await run("create_record", {
    ...base, category: "unknown", evidence: "运动手环记录", startAt: "2026-10-15 10:00", endAt: "2026-10-15 10:30",
  })).success, false);
  assert.equal((await run("create_record", { ...base, evidence: "运动手环记录", occurredOn: "2026-02-30" })).success, false);
  assert.equal((await run("create_record", {
    ...base, evidence: "运动手环记录", timeAccuracy: "exact", startAt: "2026-10-15 10:00", endAt: "2026-10-15 09:00",
  })).success, false);
  assert.equal((await run("get_records", { fromDate: "2026-10-15" })).success, false);
});

test("必须有完整时段，单侧时刻和 date_only 均不能创建或修改", async () => {
  useTempRoot();
  const partial = {
    activity: "看电影",
    category: "other",
    occurredOn: "2026-10-16",
    endAt: "2026-10-16 00:15",
    timeAccuracy: "approximate",
    origin: "user_stated",
    evidence: "用户说‘我刚看完一部电影’",
  };
  assert.equal((await run("create_record", partial)).success, false);
  assert.equal((await run("create_record", {
    ...partial, startAt: "2026-10-15 22:15", occurredOn: "2026-10-15", timeAccuracy: "date_only",
  })).success, false);
  const created = await run("create_record", {
    ...partial,
    occurredOn: "2026-10-15",
    startAt: "2026-10-15 22:15",
  });
  assert.equal(created.success, true);
  const record = created.record as Record<string, unknown>;
  assert.equal(record.startAt, "2026-10-15 22:15");
  assert.equal(record.endAt, "2026-10-16 00:15");
  assert.equal((await run("update_record", { recordId: record.id, startAt: null })).success, false);
  assert.equal((await run("update_record", { recordId: record.id, endAt: null })).success, false);
  assert.equal((await run("update_record", { recordId: record.id, timeAccuracy: "date_only" })).success, false);
});

test("旧记录按设备来源补齐类别，修改后写回显式字段", async () => {
  useTempRoot();
  const filePath = path.join(root, USER, "schedule", "life_record", "records.json");
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify([{
    id: "rec_legacy", activity: "户外骑行", occurredOn: "2026-10-15",
    startAt: "2026-10-15 10:00", endAt: "2026-10-15 10:30", timeAccuracy: "approximate",
    origin: "device_observed", sourceRef: "mihealth:sport:outdoor_riding:123",
    evidence: "设备观测", verificationStatus: "confirmed",
    createdAt: "2026-10-15 10:30", updatedAt: "2026-10-15 10:30",
  }]), "utf8");

  const listed = await run("get_records", { category: "exercise" });
  assert.equal(((listed.records as Record<string, unknown>[])[0]).category, "exercise");
  await run("update_record", { recordId: "rec_legacy", description: "设备同步" });
  const persisted = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>[];
  assert.equal(persisted[0].category, "exercise");
});
