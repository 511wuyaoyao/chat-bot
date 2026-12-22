/** 隔离真实数据和网络，验证日历静默轮次走主会话且不追加模型请求。 */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("日历强制静默仅写一次上下文，私聊时才调用模型", async t => {
  const cwd = process.cwd();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-loop-"));
  process.chdir(root);
  t.after(async () => {
    process.chdir(cwd);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
  });
  process.env.DEEPSEEK_API_KEY = "test";
  await import("../src/tools/index");
  const { getLlmClient } = await import("../src/agent/llm-client");
  const { config } = await import("../src/config/output");
  const { startCalendarDebounce } = await import("../src/scheduler/output");
  const { MessageQueue, messageRouter, setUserRouteMode } = await import("../src/router/output");
  const { createEvent } = await import("../src/tools/schedule_tools/event/output");
  const { getUltimateDeliveries } = await import("../src/tools/schedule_tools/delivery/output");
  const { changeDeliveryCompletion, runUserDeliveryScan, pendingCalendarChanges } = await import("../src/tools/schedule_tools/output");
  const user = "fixture";
  const tick = new Date("2026-12-13T17:00:41").getTime();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: tick });
  config.qq.users = [{ id: user } as typeof config.qq.users[number]];
  setUserRouteMode(user, "codex");
  createEvent(user, { title: "训练", timeRules: [{
    startAt: "2026-12-13 13:00", endAt: "2026-12-14 13:00", durationMinutes: 30, rrule: "FREQ=DAILY",
  }] });
  runUserDeliveryScan(user, "2026-12-13 17:00", { windowDays: 3 });
  const list = () => getUltimateDeliveries(user, "2026-12-13", "2026-12-14");
  const deliveryId = list()[0].id;
  changeDeliveryCompletion(user, deliveryId, true, "frontend");
  const clicked = list()[0];
  const requests: any[] = [];
  t.mock.method(getLlmClient().chat.completions, "create", async (params: any, options: any) => {
    requests.push({ ...params, messages: params.messages.slice(), options });
    return { choices: [{ message: { role: "assistant", content: "收到" }, finish_reason: "stop" }] };
  });
  const queue = new MessageQueue();
  const sent: unknown[] = [];
  queue.setAdapter({ sendMessage: async (...args: unknown[]) => { sent.push(args); return null; } } as any);
  const messages: import("../src/router/message-queue").QueuedMessage[] = [];
  const stop = startCalendarDebounce(msg => messages.push(msg));
  t.after(stop);
  t.mock.timers.tick(299999);
  assert.equal(messages.length, 0);
  t.mock.timers.tick(1);
  assert.equal(messages.length, 1);
  assert.ok(messages[0].trigger?.revision);
  queue.enqueue(messages[0]);
  queue.enqueue(messages[0]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 0);
  assert.equal(messages[0].run?.invokeAgent, false);
  assert.equal(messages[0].run?.tools, "all");
  assert.match(messages[0].raw_message, /完成本次/);
  assert.deepEqual(sent, []);
  assert.equal(pendingCalendarChanges(user), undefined);
  assert.equal(list()[0].actualAt, clicked.actualAt);
  assert.equal(list()[0].timeAccuracy, "inferred");
  setUserRouteMode(user, "assistant");
  t.mock.timers.tick(60000);
  const chat = { user_id: user, person_id: user, message_id: 123, message_type: "private" as const,
    sender: { nickname: "测试" }, raw_message: "刚才做了什么" };
  assert.equal((await messageRouter(chat)).reply, "收到");
  assert.equal(requests.length, 1);
  const history = requests[0].messages;
  const prompt = history[0].content as string;
  assert.ok(prompt.startsWith("你是"));
  assert.ok(prompt.includes("管理员的个人助理。你专注于了解用户，帮助用户沉淀知识库/安排行程/生活娱乐工作规划/信息查询/财务管理等秘书性工作。\n\n核心原则"));
  assert.match(prompt, /^物理事实工具包\n一、基础数据结构与关系/m);
  assert.doesNotMatch(prompt, /^#+ /m);
  assert.doesNotMatch(prompt.slice(prompt.indexOf("可用工具说明")), /stay_silent/);
  assert.match(history[0].content, /按原计划日期定位具体实例/);
  assert.match(history.at(-2).content, /当前时间：2026-12-13 17:06/);
  const eventText = "[TRIGGER:SILENT] " + messages[0].raw_message;
  assert.ok(!history.some((m: any) => m.role === "tool"));
  assert.ok(!JSON.stringify(history).includes("本轮仅在有依据时"));
  assert.deepEqual(history.filter((m: any) => m.role === "user").map((m: any) => m.content), [eventText, "刚才做了什么"]);

  // 入队后用户又改了日历，旧批次出队时不得触发请求或消费新操作。
  changeDeliveryCompletion(user, deliveryId, false, "frontend");
  t.mock.timers.tick(300000);
  const stale = messages[1];
  assert.ok(stale.trigger?.revision);
  changeDeliveryCompletion(user, deliveryId, true, "frontend");
  queue.enqueue(stale);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(messages.length, 2);
  assert.ok(pendingCalendarChanges(user)?.changes.length);

  // 提前发起私聊，两条 user 消息共用一次模型请求。
  const followUp = { ...chat, message_id: 124, raw_message: "最新情况呢" };
  assert.equal((await messageRouter(followUp)).reply, "收到");
  assert.equal(requests.length, 2);
  const pair = requests[1].messages.slice(-2);
  assert.deepEqual(pair.map((m: any) => m.role), ["user", "user"]);
  assert.match(pair[0].content, /完成本次/);
  assert.equal(pair[1].content, followUp.raw_message);
  assert.equal(pendingCalendarChanges(user), undefined);
  t.mock.timers.tick(300000);
  assert.equal(messages.length, 2);
});
