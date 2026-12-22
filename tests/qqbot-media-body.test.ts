/**
 * QQ 官方 Bot 富媒体上传与发送 body/路径测试。
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMediaMessageBody,
  buildMediaUploadBody,
  QQBotOfficialClient,
} from "../src/adapter/implementations/qqbot-to-onebot/client";

test("富媒体上传 body 使用 file_type 1 且不直接发送", () => {
  assert.deepEqual(buildMediaUploadBody("https://cdn.example.com/a.png"), {
    file_type: 1,
    url: "https://cdn.example.com/a.png",
    srv_send_msg: false,
  });
});

test("富媒体上传 body 携带 file_name", () => {
  assert.deepEqual(buildMediaUploadBody("https://cdn.example.com/a.png", "a.png"), {
    file_type: 1,
    url: "https://cdn.example.com/a.png",
    srv_send_msg: false,
    file_name: "a.png",
  });
});

test("富媒体消息 body 使用 msg_type 7 且不携带 content", () => {
  const body = buildMediaMessageBody("FILEINFO");
  assert.deepEqual(body, {
    msg_type: 7,
    media: { file_info: "FILEINFO" },
  });
  assert.equal("content" in body, false);
});

test("富媒体消息 body 携带 message_reference", () => {
  assert.deepEqual(buildMediaMessageBody("FILEINFO", "official-msg-id"), {
    msg_type: 7,
    media: { file_info: "FILEINFO" },
    message_reference: { message_id: "official-msg-id" },
  });
});

test("uploadC2CMedia 走单聊上传端点并返回归一化结果", async () => {
  const client = newClient();
  const captured: { path?: string; body?: unknown } = {};
  (client as any).postOpenApi = async (path: string, body: unknown) => {
    captured.path = path;
    captured.body = body;
    return { file_uuid: "uuid-1", file_info: "FILEINFO-1", ttl: 300 };
  };

  const result = await client.uploadC2CMedia("openid/user", "https://cdn.example.com/b.png");

  assert.equal(captured.path, "/v2/users/openid%2Fuser/files");
  assert.deepEqual(captured.body, {
    file_type: 1,
    url: "https://cdn.example.com/b.png",
    srv_send_msg: false,
  });
  assert.deepEqual(result, { fileInfo: "FILEINFO-1", ttlSeconds: 300 });
});

test("uploadGroupMedia 走群聊上传端点，ttl 缺失或非法时归零", async () => {
  const client = newClient();
  const captured: { path?: string } = {};
  (client as any).postOpenApi = async (path: string) => {
    captured.path = path;
    return { file_info: "FILEINFO-2" };
  };

  const result = await client.uploadGroupMedia("group-openid", "https://cdn.example.com/c.png");

  assert.equal(captured.path, "/v2/groups/group-openid/files");
  assert.deepEqual(result, { fileInfo: "FILEINFO-2", ttlSeconds: 0 });
});

test("上传响应缺少 file_info 时抛错并带上错误码信息", async () => {
  const client = newClient();
  (client as any).postOpenApi = async () => ({ code: 40034004, message: "富媒体信息转存失败" });

  await assert.rejects(
    () => client.uploadC2CMedia("openid/user", "https://cdn.example.com/d.png"),
    /缺少 file_info/
  );
});

test("sendC2CMediaMessage / sendGroupMediaMessage 使用 media body", async () => {
  const client = newClient();
  const captured: Array<{ path: string; body: unknown }> = [];
  (client as any).postOpenApi = async (path: string, body: unknown) => {
    captured.push({ path, body });
    return { id: "msg-id" };
  };

  await client.sendC2CMediaMessage("openid/user", "FILEINFO", "ref-id");
  await client.sendGroupMediaMessage("group-openid", "FILEINFO");

  assert.deepEqual(captured, [
    {
      path: "/v2/users/openid%2Fuser/messages",
      body: { msg_type: 7, media: { file_info: "FILEINFO" }, message_reference: { message_id: "ref-id" } },
    },
    {
      path: "/v2/groups/group-openid/messages",
      body: { msg_type: 7, media: { file_info: "FILEINFO" } },
    },
  ]);
});

function newClient(): QQBotOfficialClient {
  return new QQBotOfficialClient({
    appId: "appid",
    appSecret: "secret",
    logger: noopLogger,
  });
}

const noopLogger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};
