/** 隔离网络和用户数据，覆盖消息隔离、撤回、待发箱恢复与残行容错。 */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test("消息队列与主动提醒可靠性", async t => {
  const cwd = process.cwd();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "delivery-recovery-"));
  process.chdir(root);
  t.after(async () => {
    process.chdir(cwd);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
  });
  process.env.DEEPSEEK_API_KEY = "test";
  t.mock.method(globalThis, "fetch", async () => { throw Error("offline"); });
  await import("../src/tools/index");
  const { MessageQueue, isRecalled, getOrCreateSession, setUserRouteMode } = await import("../src/router/output");
  const { getLlmClient } = await import("../src/agent/llm-client");
  const { config } = await import("../src/config/output");
  const { startDeliveryScanner } = await import("../src/scheduler/output");
  const { createTask, updateTask } = await import("../src/tools/schedule_tools/task/output");
  const { createMarker } = await import("../src/tools/schedule_tools/marker/output");
  const { appendCalendarChange, pendingCalendarChanges, readPendingChats } = await import("../src/tools/schedule_tools/delivery/output");
  const user = "recover";
  config.qq.users = [{ id: user } as typeof config.qq.users[number]];
  const requests: any[] = [];
  let modelReply = "收到";
  t.mock.method(getLlmClient().chat.completions, "create", async (_params: any, options: any) => {
    if (_params.tools?.some((tool: any) => tool.function.name === "push_topic")) {
      return { choices: [{ message: { role: "assistant", content: "完成" }, finish_reason: "stop" }] };
    }
    requests.push(options);
    if (modelReply || !_params.messages.at(-1).content?.startsWith("[TRIGGER:OPTIONAL_REPLY]")) {
      return { choices: [{ message: { role: "assistant", content: modelReply }, finish_reason: "stop" }] };
    }
    return { choices: [{ message: { role: "assistant", content: null, tool_calls: [
      { id: "quiet", type: "function", function: { name: "stay_silent", arguments: "{}" } },
    ] }, finish_reason: "tool_calls" }] };
  });
  const q = new MessageQueue(new Set(["模拟模型失败"]));
  const sent: string[] = [];
  let accepted = true;
  q.setAdapter({ sendMessage: async (_type: string, uid: string) => {
    sent.push(uid);
    return accepted ? 998 : null;
  } } as any);
  const chat = { user_id: "alpha", message_id: 71, message_type: "private" as const,
    sender: { nickname: "测试" }, raw_message: "测试消息" };
  const reply = { message_id: 71, user_id: "alpha", raw_message: "测试消息" };
  q.enqueue(chat);
  const signal = (q as any).controller.signal;
  q.enqueue({ ...chat, user_id: "beta", message_id: 72, reply });
  q.enqueue({ ...chat, message_id: 73, reply: { ...reply, message_id: 99 } });
  q.recall("beta", 71);
  assert.equal(isRecalled(71, "alpha"), false);
  assert.equal(signal.aborted, false);
  await tick();
  assert.deepEqual(sent, ["alpha", "beta", "alpha"]);
  const session = getOrCreateSession("alpha");
  const history = () => fs.readFileSync(path.join(root, "data", "alpha", "session", session, "main", "context.json"), "utf8");
  assert.match(history(), /"message_id"\s*:\s*"71"/);
  const topic = () => fs.readFileSync(path.join(root, "data", "alpha", "session", session, "topic", "context.json"), "utf8");
  assert.match(topic(), /"message_id"\s*:\s*"71"/);
  setUserRouteMode("alpha", "codex");
  q.recall("alpha", 71);
  assert.doesNotMatch(history(), /"message_id"\s*:\s*"71"/);
  assert.doesNotMatch(topic(), /"message_id"\s*:\s*"71"/);
  assert.match(history(), /"message_id"\s*:\s*"73"/);
  setUserRouteMode("alpha", "assistant");
  q.enqueue({ ...chat, message_id: 74 });
  const active = (q as any).controller.signal;
  q.enqueue({ ...chat, message_id: 75, reply: { ...reply, message_id: 74 } });
  assert.equal(active.aborted, true);
  await tick();

  const edit = (deliveryId: string) => appendCalendarChange("log", {
    deliveryId, source: "frontend", action: "complete", ownerType: "event", ownerId: "evt",
    title: "事项", before: "2026-12-15 09:00", changedAt: "2026-12-15 10:00",
  });
  edit("first");
  const dir = path.join(root, "data", "log", "schedule", "delivery");
  fs.appendFileSync(path.join(dir, "changes.jsonl"), '{"partial":');
  edit("second");
  const batch = pendingCalendarChanges("log")!;
  assert.deepEqual(batch.changes.map(item => item.deliveryId), ["first", "second"]);
  assert.equal(fs.readdirSync(dir).filter(file => file.endsWith(".bad")).length, 1);
  batch.acknowledge();
  assert.equal(pendingCalendarChanges("log"), undefined);

  const at = "2026-12-15 11:00";
  accepted = false;
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: new Date("2026-12-15T11:00:00").getTime() });
  const data = { proactiveChat: true, timeRules: [{ startAt: at, endAt: at }] };
  createTask(user, { ...data, title: "任务" });
  createMarker(user, { ...data, title: "标记" });
  const start = () => startDeliveryScanner(msg => q.enqueue(msg));
  let stop = start();
  t.after(() => stop());
  await tick();
  assert.equal(readPendingChats(user).length, 2);
  assert.ok(readPendingChats(user).every(row => row.reply === "收到" && row.attempts === 1));
  const accountHistory = () => JSON.parse(fs.readFileSync(path.join(root, "data", user, "session",
    getOrCreateSession(user), "main", "context.json"), "utf8")).filter((m: any) => m.role === "assistant" && m.content === "收到");
  assert.equal(accountHistory().length, 0);
  const count = requests.length;
  stop();
  stop = start();
  accepted = true;
  t.mock.timers.tick(59999);
  assert.equal(sent.filter(uid => uid === user).length, 2);
  t.mock.timers.tick(1);
  await tick();
  assert.equal(sent.filter(uid => uid === user).length, 4);
  assert.equal(requests.length, count);
  assert.equal(accountHistory().length, 2);
  assert.deepEqual(readPendingChats(user), []);
  stop();
  stop = start();
  t.mock.timers.tick(300000);
  assert.equal(sent.filter(uid => uid === user).length, 4);
  accepted = false;
  const later = "2026-12-15 11:06";
  createTask(user, { title: "重试上限", proactiveChat: true, timeRules: [{ startAt: later, endAt: later }] });
  await tick();
  for (const wait of [60_000, 120_000, 240_000]) {
    t.mock.timers.tick(wait);
    await tick();
  }
  assert.equal(sent.filter(uid => uid === user).length, 7);
  assert.deepEqual(readPendingChats(user), []);
  const last = "2026-12-15 11:13";
  modelReply = "模拟模型失败";
  const cancelled = createTask(user, { title: "取消重试", proactiveChat: true, timeRules: [{ startAt: last, endAt: last }] });
  await tick();
  assert.deepEqual(readPendingChats(user), []);
  updateTask(user, cancelled.id, { status: "completed" });
  await tick();
  t.mock.timers.tick(120000);
  await tick();
  assert.deepEqual(readPendingChats(user), []);
  assert.equal(sent.filter(uid => uid === user).length, 7);
  // 主动静默即成功消费，不能当作没有平台回执而重试。
  modelReply = "";
  const beforeSilent = requests.length;
  const quietAt = "2026-12-15 11:15";
  createMarker(user, { title: "静默", proactiveChat: true, timeRules: [{ startAt: quietAt, endAt: quietAt }] });
  await tick();
  t.mock.timers.tick(120000);
  await tick();
  assert.equal(requests.length, beforeSilent + 1);
  assert.deepEqual(readPendingChats(user), []);
  assert.equal(sent.filter(uid => uid === user).length, 7);
});
