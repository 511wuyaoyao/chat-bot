/**
 * QQ 官方 Bot 消息段到发送 part 列表的转换测试。
 */

import test from "node:test";
import assert from "node:assert/strict";
import { oneBotMessageToQQBotParts } from "../src/adapter/implementations/qqbot-to-onebot/message";

test("纯文本消息产出单个 text part", () => {
  const plan = oneBotMessageToQQBotParts("主动消息");

  assert.deepEqual(plan, {
    parts: [{ kind: "text", content: "主动消息" }],
  });
});

test("reply 段只产出 referenceMessageId，不产出 part", () => {
  const plan = oneBotMessageToQQBotParts([
    { type: "reply", data: { id: 123456 } },
    { type: "text", data: { text: "收到" } },
  ]);

  assert.deepEqual(plan, {
    parts: [{ kind: "text", content: "收到" }],
    referenceMessageId: "123456",
  });
});

test("文本与图片按原顺序拆分，图片两侧的文本不合并", () => {
  const plan = oneBotMessageToQQBotParts([
    { type: "text", data: { text: "先看这张" } },
    { type: "image", data: { file: "https://cdn.example.com/a.png", url: "https://cdn.example.com/a.png" } },
    { type: "text", data: { text: "再看这张" } },
  ]);

  assert.deepEqual(plan.parts, [
    { kind: "text", content: "先看这张" },
    { kind: "image", url: "https://cdn.example.com/a.png" },
    { kind: "text", content: "再看这张" },
  ]);
});

test("相邻 text 段合并为一个 text part", () => {
  const plan = oneBotMessageToQQBotParts([
    { type: "text", data: { text: "前半" } },
    { type: "text", data: { text: "后半" } },
  ]);

  assert.deepEqual(plan.parts, [{ kind: "text", content: "前半后半" }]);
});

test("图片优先取 data.url，非 http(s) 来源保留为无 url 的 image part", () => {
  const withUrl = oneBotMessageToQQBotParts([
    { type: "image", data: { file: "base64://xxx", url: "https://cdn.example.com/b.png" } },
  ]);
  assert.deepEqual(withUrl.parts, [{ kind: "image", url: "https://cdn.example.com/b.png" }]);

  const withoutUrl = oneBotMessageToQQBotParts([
    { type: "image", data: { file: "base64://xxx" } },
  ]);
  assert.deepEqual(withoutUrl.parts, [{ kind: "image", url: undefined }]);
});

test("at 段忽略，未知段降级为占位文本", () => {
  const plan = oneBotMessageToQQBotParts([
    { type: "at", data: { qq: "123" } },
    { type: "face", data: { id: "1" } },
  ]);

  assert.deepEqual(plan.parts, [{ kind: "text", content: "[face]" }]);
});

test("空文本消息不产出 part", () => {
  assert.deepEqual(oneBotMessageToQQBotParts("   "), { parts: [] });
  assert.deepEqual(oneBotMessageToQQBotParts([]), { parts: [] });
});
