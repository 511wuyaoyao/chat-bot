// 用真实调度器、消息队列与虚拟时钟验收两类触发器的隔离和投递边界。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

const cwd = process.cwd();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "trigger-acceptance-"));
test.before(() => {
  process.chdir(root);
  process.env.DEEPSEEK_API_KEY = "test";
});
test.after(async () => {
  process.chdir(cwd);
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5 });
});
test.beforeEach(t => {
  t.mock.method(globalThis, "fetch", async () => { throw Error("offline"); });
});

test("主动提醒不领取前端批次，推理中取消不外发，合并期间的私聊只领取一次", async t => {
  const shutdown: Array<() => void> = [];
  t.after(() => { for (const stop of shutdown.reverse()) stop(); });
  await import("../src/tools/index");
  const { getLlmClient } = await import("../src/agent/llm-client");
  const { config } = await import("../src/config/output");
  const { MessageQueue, setUserRouteMode } = await import("../src/router/output");
  const { startDeliveryScanner, startCalendarDebounce } = await import("../src/scheduler/output");
  const { createMarker, deleteMarker } = await import("../src/tools/schedule_tools/marker/output");
  const { appendCalendarChange, pendingCalendarChanges, readPendingChats } =
    await import("../src/tools/schedule_tools/delivery/output");
  const user = "acceptance";
  config.qq.users = [{ id: user } as typeof config.qq.users[number]];
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: new Date("2026-12-14T10:00:00").getTime() });
  const requests: Array<{ users: string[]; tools: string[] }> = [];
  let resume!: () => void;
  const hold = new Promise<void>(resolve => { resume = resolve; });
  t.mock.method(getLlmClient().chat.completions, "create", async (params: any) => {
    if (params.tools?.some((tool: any) => tool.function.name === "push_topic")) {
      return { choices: [{ message: { role: "assistant", content: "完成" }, finish_reason: "stop" }] };
    }
    const users = params.messages.filter((m: any) => m.role === "user").map((m: any) => m.content);
    requests.push({ users, tools: params.tools.map((tool: any) => tool.function.name) });
    if (requests.length === 1) await hold;
    return { choices: [{ message: { role: "assistant", content: "回复" + requests.length }, finish_reason: "stop" }] };
  });
  const queue = new MessageQueue();
  const sent: string[] = [];
  queue.setAdapter({ sendMessage: async (_type: string, _uid: string, body: string) => {
    sent.push(body);
    return 100 + sent.length;
  } } as any);
  const edit = (title: string) => appendCalendarChange(user, {
    source: "frontend", action: "complete", ownerType: "event", ownerId: title, title,
    deliveryId: title, before: "2026-12-14 09:00", changedAt: "2026-12-14 10:00",
  });
  setUserRouteMode(user, "codex");
  shutdown.push(startCalendarDebounce(msg => queue.enqueue(msg)));
  edit("日历批次甲");
  const at = "2026-12-14 10:00";
  const marker = createMarker(user, { title: "临时主动标记", proactiveChat: true, timeRules: [{ startAt: at, endAt: at }] });
  shutdown.push(startDeliveryScanner(msg => queue.enqueue(msg)));
  await flush();
  assert.equal(requests.length, 1);
  assert.ok(requests[0].tools.includes("stay_silent"));
  assert.match(requests[0].users.at(-1)!, /^\[TRIGGER:OPTIONAL_REPLY\]/);
  assert.match(requests[0].users.at(-1)!, /临时主动标记/);
  assert.doesNotMatch(requests[0].users.join(""), /日历批次甲/);
  deleteMarker(user, marker.id);
  await flush();
  resume();
  await flush();
  assert.deepEqual(sent, []);
  assert.deepEqual(readPendingChats(user), []);
  assert.equal(pendingCalendarChanges(user)?.changes.length, 1);

  setUserRouteMode(user, "assistant");
  queue.enqueue({ user_id: user, message_id: 42, message_type: "private", sender: { nickname: "测试" },
    raw_message: "现在如何", original_raw_message: "现在如何", category: "private_user_chat", reply: null });
  await flush();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].tools, requests[0].tools);
  assert.ok(requests[1].tools.includes("create_task"));
  assert.match(requests[1].users.at(-2)!, /日历批次甲/);
  assert.equal(requests[1].users.at(-1), "现在如何");
  assert.equal(pendingCalendarChanges(user), undefined);
  assert.deepEqual(sent, ["回复2"]);

  edit("日历批次乙");
  t.mock.timers.tick(300000);
  await flush();
  assert.equal(requests.length, 2);
  assert.equal(pendingCalendarChanges(user), undefined);
  assert.deepEqual(sent, ["回复2"]);
});

test("执行回执区分跳过、禁用推理、重发成功和平台失败", async () => {
  const { MessageQueue, triggerConfig } = await import("../src/router/output");
  const queue = new MessageQueue();
  const results: Array<{ status: string; invoked: boolean; sent: boolean; messageId?: number | null }> = [];
  const run = triggerConfig({ invokeAgent: false, writeContext: false, readContext: false });
  const user = "acceptance";
  const delivered: string[] = [];
  queue.setAdapter({ sendMessage: async (_type: string, _user: string, text: string) => {
    delivered.push(text);
    return text === "已缓存" ? 1024 : null;
  } } as any);
  const base = {
    user_id: user, message_type: "private" as const, sender: { nickname: "测试" },
    raw_message: "触发", original_raw_message: "触发", category: "private_user_chat" as const, reply: null,
    run,
  };
  const finish = (result: typeof results[number]) => { results.push(result); };
  queue.enqueue({ ...base, message_id: -101, trigger: { valid: () => false, finish } });
  queue.enqueue({ ...base, message_id: -105, run: triggerConfig(), trigger: { prepare: () => undefined, finish } });
  const steps: string[] = [];
  const prepare = () => {
    steps.push("领取");
    return {
      acknowledge: () => { steps.push("确认"); },
      release: () => { steps.push("释放"); },
    };
  };
  queue.enqueue({ ...base, message_id: -102, trigger: { prepare, finish } });
  queue.enqueue({ ...base, message_id: -103, trigger: { cachedReply: "已缓存", prepare, finish } });
  queue.enqueue({ ...base, message_id: -104, trigger: { cachedReply: "未送达", finish } });
  await flush();
  assert.deepEqual(delivered, ["已缓存", "未送达"]);
  assert.deepEqual(steps, ["领取", "确认", "释放"]);
  assert.deepEqual(results.map(r => [r.status, r.invoked, r.sent, r.messageId ?? null]), [
    ["skipped", false, false, null], ["skipped", false, false, null],
    ["completed", false, false, null],
    ["completed", false, true, 1024], ["failed", false, false, null],
  ]);
});

test("主 Agent 初始化异常后释放已领取批次，下一条同用户消息正常执行", async t => {
  const { MessageQueue, triggerConfig } = await import("../src/router/output");
  const { toolRegistry } = await import("../src/agent/output");
  const queue = new MessageQueue();
  const steps: string[] = [];
  const prepare = () => ({
    release: () => { steps.push("释放"); },
    acknowledge: () => { steps.push("确认"); },
  });
  const message = {
    user_id: "trigger-failure", message_type: "private" as const, sender: { nickname: "测试" },
    raw_message: "失败恢复", original_raw_message: "失败恢复", category: "private_user_chat" as const,
    reply: null, trigger: { prepare, finish: (result: { status: string }) => { steps.push(result.status); } },
  };
  t.mock.method(toolRegistry, "getDefinitions", () => { throw Error("模拟工具初始化异常"); });
  queue.enqueue({ ...message, message_id: -301, run: triggerConfig({ writeContext: false }) });
  queue.enqueue({ ...message, message_id: -302, run: triggerConfig({ invokeAgent: false, writeContext: false }) });
  await flush();
  assert.deepEqual(steps, ["释放", "failed", "确认", "释放", "completed"]);
});

test("同一来源排队时，重复、替换与撤回分别回执，保留最新版本", async () => {
  const { MessageQueue, triggerConfig } = await import("../src/router/output");
  const queue = new MessageQueue();
  const outcomes: string[] = [];
  const delivered: string[] = [];
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  queue.setAdapter({ sendMessage: async (_type: string, _user: string, text: string) => {
    if (text === "占位") await gate;
    delivered.push(text);
    return delivered.length;
  } } as any);
  const send = (id: number, title: string, revision: number, key: string) => queue.enqueue({
    user_id: "queue-test", message_type: "private", sender: { nickname: "测试" }, message_id: id,
    raw_message: title, original_raw_message: title, category: "private_user_chat", reply: null,
    run: triggerConfig({ writeContext: false }),
    trigger: { key, revision, cachedReply: title, finish: result => outcomes.push(title + "/" + result.status) },
  });
  send(-201, "占位", 0, "hold");
  send(-202, "旧版", 1, "batch");
  send(-203, "重复", 1, "batch");
  send(-204, "新版", 2, "batch");
  send(-206, "迟到", 1, "batch");
  send(-205, "撤回", 1, "other");
  queue.recall("queue-test", -205);
  resume();
  await flush();
  assert.deepEqual(delivered, ["占位", "新版"]);
  assert.deepEqual(outcomes.sort(), [
    "占位/completed", "旧版/skipped", "重复/skipped", "新版/completed", "迟到/skipped", "撤回/skipped",
  ].sort());
});
