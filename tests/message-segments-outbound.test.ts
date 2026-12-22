/**
 * 出站 CQ 码转消息段的白名单测试（只放行 text/image）。
 */

import test from "node:test";
import assert from "node:assert/strict";
import { buildOutboundMessageSegments } from "../src/platform/internal/message-segments";

test("纯文本不转段，返回 null 保持原字符串发送", () => {
  assert.equal(buildOutboundMessageSegments("你好"), null);
  assert.equal(buildOutboundMessageSegments(""), null);
  assert.equal(buildOutboundMessageSegments("   "), null);
});

test("图片 CQ 码转换为 image 段", () => {
  assert.deepEqual(buildOutboundMessageSegments("[CQ:image,file=https://cdn.example.com/a.png]"), [
    { type: "image", data: { file: "https://cdn.example.com/a.png" } },
  ]);
});

test("文本与图片混排按原顺序转换", () => {
  assert.deepEqual(
    buildOutboundMessageSegments("看这个 [CQ:image,file=https://cdn.example.com/b.png] 好看吗"),
    [
      { type: "text", data: { text: "看这个 " } },
      { type: "image", data: { file: "https://cdn.example.com/b.png" } },
      { type: "text", data: { text: " 好看吗" } },
    ]
  );
});

test("含非 text/image 的 CQ 码整体回退为纯文本", () => {
  assert.equal(buildOutboundMessageSegments("[CQ:at,qq=123] 在吗"), null);
  assert.equal(buildOutboundMessageSegments("[CQ:image,file=https://x/y.png][CQ:face,id=1]"), null);
});

test("CQ 参数转义可解析", () => {
  const segments = buildOutboundMessageSegments("[CQ:image,file=https://x/y.png&#44;z=1]");
  assert.deepEqual(segments, [
    { type: "image", data: { file: "https://x/y.png,z=1" } },
  ]);
});
