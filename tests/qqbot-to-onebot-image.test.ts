/**
 * QQ 官方 Bot 入站图片附件转 OneBot image 段测试。
 */

import test from "node:test";
import assert from "node:assert/strict";
import { qqBotRawEventToOneBot11 } from "../src/adapter/implementations/qqbot-to-onebot/to-onebot11";

test("官方聊天记录携带内层文本时展开，只有摘要时保持原样", () => {
  const summary = "[群聊的聊天记录]\n=== 消息 1 ===\n[发送者] 盖塔抛瓦";
  const base = { id: "record-text", message_type: 102, author: { user_openid: "openid-user" }, content: summary };
  const nested = qqBotRawEventToOneBot11({
    t: "C2C_MESSAGE_CREATE",
    d: { ...base, msg_elements: [{ type: "forward", data: { messages: [{ content: "内层正文", message: [{ type: "text", data: { text: "更深一层" } }] }] } }] },
  });
  assert.equal((nested as any).raw_message, `${summary}\n内层正文\n更深一层`);
  const empty = qqBotRawEventToOneBot11({ t: "C2C_MESSAGE_CREATE", d: base });
  assert.equal((empty as any).raw_message, summary);
});

test("官方聊天记录正文中的图片附件 URL 转成 image 段", () => {
  const url = "https://multimedia.nt.qq.com.cn/download?appid=1406&fileid=abc&rkey=xyz&spec=0";
  const event = qqBotRawEventToOneBot11({
    t: "C2C_MESSAGE_CREATE",
    d: {
      id: "flattened-record-image",
      message_type: 102,
      author: { user_openid: "openid-user" },
      content: `[群聊的聊天记录]\n=== 消息 1 ===\n[消息内容] 特别好看\n[附件1] 类型:图片 文件名:a.png 尺寸:658x537 URL:${url}`,
    },
  });
  assert.deepEqual((event as any).message.filter((segment: any) => segment.type === "image"), [
    { type: "image", data: { file: url, url } },
  ]);
});

test("官方聊天记录及嵌套聊天记录的图片递归转成 image 段", () => {
  const event = qqBotRawEventToOneBot11({
    t: "C2C_MESSAGE_CREATE",
    d: {
      id: "nested-record-images",
      content: "看聊天记录",
      author: { user_openid: "openid-user" },
      msg_elements: [{
        type: "forward",
        data: {
          messages: [
            { message: [{ type: "image", data: { url: "https://example.com/outer.png" } }] },
            { message: [{ type: "forward", data: {
              messages: [{ attachments: [{ url: "https://example.com/inner.png", content_type: "image/png" }] }],
            } }] },
          ],
        },
      }],
    },
  });
  assert.deepEqual((event as any).message.filter((segment: any) => segment.type === "image"), [
    { type: "image", data: { file: "https://example.com/outer.png", url: "https://example.com/outer.png" } },
    { type: "image", data: { file: "https://example.com/inner.png", url: "https://example.com/inner.png" } },
  ]);
});

test("官方 102 聊天记录的多层 msg_elements 附件会被识别", () => {
  const event = qqBotRawEventToOneBot11({
    t: "C2C_MESSAGE_CREATE",
    d: {
      id: "official-record-102",
      message_type: 102,
      content: "[群聊的聊天记录]\n=== 消息 1 ===\n[消息内容] 特别好看",
      author: { user_openid: "openid-user" },
      msg_elements: [{
        message_type: 102,
        content: "特别好看",
        attachments: [{ url: "https://example.com/first.png", content_type: "image/png" }],
        msg_elements: [{
          message_type: 102,
          msg_elements: [{ attachments: [{ url: "https://example.com/second.png", content_type: "image/png" }] }],
        }],
      }],
    },
  });
  assert.deepEqual((event as any).message.filter((segment: any) => segment.type === "image").map((segment: any) => segment.data.url), [
    "https://example.com/first.png",
    "https://example.com/second.png",
  ]);
});

test("私聊图片附件转换为 OneBot image 段", () => {
  const event = qqBotRawEventToOneBot11({
    t: "C2C_MESSAGE_CREATE",
    id: "event-image-private",
    d: {
      id: "official-image-private",
      content: "看看这个",
      timestamp: "2026-10-09T12:00:00+08:00",
      author: { user_openid: "openid-user" },
      attachments: [
        { url: "https://multimedia.nt.qq.com.cn/a.png", content_type: "image/png", filename: "a.png" },
      ],
    },
  });

  assert.equal(event?.post_type, "message");
  assert.deepEqual((event as any).message, [
    { type: "text", data: { text: "看看这个" } },
    {
      type: "image",
      data: { file: "https://multimedia.nt.qq.com.cn/a.png", url: "https://multimedia.nt.qq.com.cn/a.png" },
    },
  ]);
});

test("群聊图片附件与 reply 段共存时保持 reply → text → image 顺序", () => {
  const event = qqBotRawEventToOneBot11({
    t: "GROUP_AT_MESSAGE_CREATE",
    id: "event-image-group",
    d: {
      id: "official-image-group",
      content: "这张图",
      group_openid: "group-openid",
      author: { member_openid: "member-openid" },
      message_reference: { message_id: "official-referenced" },
      attachments: [
        { url: "https://multimedia.nt.qq.com.cn/b.jpg", content_type: "image/jpg" },
      ],
    },
  });

  assert.equal(event?.post_type, "message");
  const message = (event as any).message as Array<{ type: string }>;
  assert.deepEqual(message.map((segment) => segment.type), ["reply", "text", "image"]);
});

test("msg_elements 中的图片元素也会被提取", () => {
  const event = qqBotRawEventToOneBot11({
    t: "C2C_MESSAGE_CREATE",
    id: "event-image-element",
    d: {
      id: "official-image-element",
      timestamp: "2026-10-09T12:00:00+08:00",
      author: { user_openid: "openid-user" },
      msg_elements: [
        { type: "image", url: "https://multimedia.nt.qq.com.cn/c.webp" },
      ],
    },
  });

  assert.equal(event?.post_type, "message");
  assert.deepEqual((event as any).message, [
    { type: "text", data: { text: "" } },
    {
      type: "image",
      data: { file: "https://multimedia.nt.qq.com.cn/c.webp", url: "https://multimedia.nt.qq.com.cn/c.webp" },
    },
  ]);
});

test("非图片附件与非 http 链接被忽略", () => {
  const event = qqBotRawEventToOneBot11({
    t: "C2C_MESSAGE_CREATE",
    id: "event-image-skip",
    d: {
      id: "official-image-skip",
      content: "文件消息",
      timestamp: "2026-10-09T12:00:00+08:00",
      author: { user_openid: "openid-user" },
      attachments: [
        { url: "https://multimedia.nt.qq.com.cn/d.mp4", content_type: "video/mp4" },
        { url: "file:///tmp/e.png", content_type: "image/png" },
        { url: "not-a-url", content_type: "image/png" },
      ],
    },
  });

  assert.equal(event?.post_type, "message");
  assert.deepEqual((event as any).message, [
    { type: "text", data: { text: "文件消息" } },
  ]);
});

test("attachments 与 msg_elements 重复的同一图片只产出一个 image 段", () => {
  const url = "https://multimedia.nt.qq.com.cn/f.png";
  const event = qqBotRawEventToOneBot11({
    t: "C2C_MESSAGE_CREATE",
    id: "event-image-dedupe",
    d: {
      id: "official-image-dedupe",
      timestamp: "2026-10-09T12:00:00+08:00",
      author: { user_openid: "openid-user" },
      attachments: [{ url, content_type: "image/png" }],
      msg_elements: [{ type: "image", url }],
    },
  });

  assert.equal(event?.post_type, "message");
  assert.deepEqual((event as any).message, [
    { type: "text", data: { text: "" } },
    { type: "image", data: { file: url, url } },
  ]);
});

test("attachments 缺失 content_type 时按 http 直链接受", () => {
  const event = qqBotRawEventToOneBot11({
    t: "C2C_MESSAGE_CREATE",
    id: "event-image-no-content-type",
    d: {
      id: "official-image-no-content-type",
      timestamp: "2026-10-09T12:00:00+08:00",
      author: { user_openid: "openid-user" },
      attachments: [{ url: "https://multimedia.nt.qq.com.cn/g.png" }],
    },
  });

  assert.equal(event?.post_type, "message");
  assert.deepEqual((event as any).message, [
    { type: "text", data: { text: "" } },
    {
      type: "image",
      data: { file: "https://multimedia.nt.qq.com.cn/g.png", url: "https://multimedia.nt.qq.com.cn/g.png" },
    },
  ]);
});
