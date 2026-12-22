// 在隔离目录中模拟一木同步、五分钟探测、调度、主模型和平台回执。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import test from "node:test";

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test("一木仅为新增账单唤醒主 Agent，支持静默、显式发送、手动关闭及去重", async t => {
  const cwd = process.cwd();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bill-trigger-"));
  process.chdir(root);
  const stops: (() => void)[] = [];
  t.after(async () => {
    for (const stop of stops.reverse()) stop();
    process.chdir(cwd);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  process.env.DEEPSEEK_API_KEY = "test";
  await import("../src/tools/index");
  const { config } = await import("../src/config/output");
  const { configureAccountingUser, startAccountingSync, syncAccountingUser } =
    await import("../src/tools/accounting_tools/output");
  const { readMarkers, updateMarker } = await import("../src/tools/schedule_tools/marker/output");
  const { readPendingChats } = await import("../src/tools/schedule_tools/delivery/output");
  const { MessageQueue } = await import("../src/router/output");
  const { startDeliveryScanner } = await import("../src/scheduler/output");
  const { getLlmClient } = await import("../src/agent/llm-client");
  const uid = "trigger-demo";
  config.qq.users = [{ id: uid } as typeof config.qq.users[number]];
  configureAccountingUser(uid, { enabled: true, yimuUserId: "42", token: "fake", categoryTypes: { "1": "expense" } });
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: Date.parse("2026-12-20T19:10:00+08:00") });
  const bill = (id: number) => ({ id, time: Date.now(), cost: 8.21, parentCategoryId: 1,
    billShareInfo: '{"childCategoryName":"清洁"}', remark: "洗衣", poiAddress: "校园洗衣房" });
  const bills = [bill(1)];
  const cursors: number[] = [];
  let syncTime = 100;
  let changed = false;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const cursor = Number(String(url).split("/").at(-1));
    cursors.push(cursor);
    if (cursor) return Response.json({ syncTime: syncTime + 1, ...(changed ? { Bill: bills.slice(-1) } : {}) });
    changed = false;
    return Response.json({ syncTime: ++syncTime, Bill: bills });
  });
  const prompts: string[] = [], sent: string[] = [];
  t.mock.method(getLlmClient().chat.completions, "create", async (params: any) => {
    const tools = params.tools.map((tool: any) => tool.function.name);
    if (tools.includes("push_topic")) return { choices: [{ finish_reason: "stop", message: { role: "assistant", content: "结束" } }] };
    assert.ok(tools.includes("stay_silent") && tools.includes("create_task"));
    prompts.push(params.messages.at(-1).content);
    if (prompts.length !== 1) return { choices: [{ finish_reason: "stop", message: { role: "assistant", content: "需要告知" } }] };
    return { choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null,
      tool_calls: [{ id: "quiet", type: "function", function: { name: "stay_silent", arguments: "{}" } }] } }] };
  });
  const q = new MessageQueue();
  q.setAdapter({ sendMessage: async (_type: string, _id: string, text: string) => { sent.push(text); return 99; } } as any);
  stops.push(startDeliveryScanner(msg => q.enqueue(msg)));
  stops.push(startAccountingSync());
  await flush();
  assert.equal(readMarkers(uid)[0].proactiveChat, undefined);
  t.mock.timers.tick(300000);
  await flush();
  assert.deepEqual(cursors, [0, 101]);
  assert.equal(prompts.length, 0);
  bills.push(bill(2));
  changed = true;
  t.mock.timers.tick(299999);
  await flush();
  assert.deepEqual(cursors, [0, 101]);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(cursors, [0, 101, 101, 0]);
  const marker = readMarkers(uid).find(m => m.sourceText === "yimu-bill:2")!;
  assert.equal(marker.proactiveChat, true);
  assert.equal(prompts.length, 1);
  for (const phrase of ["[TRIGGER:OPTIONAL_REPLY]", "大多数情况下无需主动回复", "stay_silent", "校园洗衣房", "洗衣", "清洁", "8.21", "19:15"]) {
    assert.ok(prompts[0].includes(phrase), phrase);
  }
  assert.doesNotMatch(prompts[0], /请你主动开口|yimu-bill:|mkr_/);
  assert.deepEqual(sent, []);
  assert.deepEqual(readPendingChats(uid), []);
  bills[1].time += 60000;
  await syncAccountingUser(uid);
  await flush();
  assert.equal(prompts.length, 1);
  updateMarker(uid, marker.id, { proactiveChat: false });
  bills[1].remark = "更新备注";
  bills.push(bill(3));
  await syncAccountingUser(uid);
  await flush();
  assert.equal(readMarkers(uid).find(m => m.id === marker.id)?.proactiveChat, undefined);
  assert.equal(prompts.length, 2);
  assert.deepEqual(sent, ["需要告知"]);
  assert.deepEqual(readPendingChats(uid), []);
});
