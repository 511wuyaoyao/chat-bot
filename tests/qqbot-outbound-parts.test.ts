/**
 * QQ 官方 Bot 出站拆包、降级与 file_info 缓存测试（用桩 client，不联网）。
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createQQBotToOneBot11Adapter } from "../src/adapter/implementations/qqbot-to-onebot/adapter";

test("文本与图片按顺序拆成多条消息发送，返回首条 message_id", async () => {
  const { adapter, calls, client } = createAdapter();

  const data = await adapter.sendPrivateMsg({
    user_id: "openid-user",
    message: [
      { type: "text", data: { text: "看这张" } },
      { type: "image", data: { file: "https://cdn.example.com/a.png", url: "https://cdn.example.com/a.png" } },
    ],
  });

  assert.deepEqual(calls.map((call) => call.method), [
    "sendC2CMessage",
    "uploadC2CMedia",
    "sendC2CMediaMessage",
  ]);
  assert.deepEqual(calls[1].args, ["openid-user", "https://cdn.example.com/a.png"]);
  assert.deepEqual(calls[2].args, ["openid-user", "FILEINFO-stub", undefined]);
  assert.equal(typeof data?.message_id, "number");
  assert.equal((adapter as any).sentMessages.size, 2);
  assert.equal(client.sendC2CMediaMessage.count, 1);
});

test("message_reference 只挂在第一条文本消息上，图片消息不引用", async () => {
  const { adapter, calls } = createAdapter();

  await adapter.sendPrivateMsg({
    user_id: "openid-user",
    message: [
      { type: "reply", data: { id: 123456 } },
      { type: "text", data: { text: "收到" } },
      { type: "image", data: { url: "https://cdn.example.com/b.png" } },
    ],
  });

  assert.deepEqual(calls[0].args, ["openid-user", "收到", "123456"]);
  assert.equal(calls[2].args[2], undefined);
});

test("上传失败时该图片降级为占位文本", async () => {
  const { adapter, calls } = createAdapter({
    uploadFails: true,
    imageFallbackText: "（图片发送失败）",
  });

  const data = await adapter.sendPrivateMsg({
    user_id: "openid-user",
    message: [{ type: "image", data: { url: "https://cdn.example.com/c.png" } }],
  });

  assert.deepEqual(calls.map((call) => call.method), ["uploadC2CMedia", "sendC2CMessage"]);
  assert.deepEqual(calls[1].args, ["openid-user", "（图片发送失败）", undefined]);
  assert.equal(typeof data?.message_id, "number");
});

test("非 http(s) 图片不尝试上传，直接降级为占位文本", async () => {
  const { adapter, calls } = createAdapter({ imageFallbackText: "（图片发送失败）" });

  await adapter.sendGroupMsg({
    group_id: "group-openid",
    message: [{ type: "image", data: { file: "base64://xxx" } }],
  });

  assert.deepEqual(calls.map((call) => call.method), ["sendGroupMessage"]);
  assert.deepEqual(calls[0].args, ["group-openid", "（图片发送失败）", undefined]);
});

test("同一 scene/目标/url 的 file_info 命中缓存，二次发送不再上传", async () => {
  const { adapter, client } = createAdapter();
  const message = [{ type: "image" as const, data: { url: "https://cdn.example.com/d.png" } }];

  await adapter.sendPrivateMsg({ user_id: "openid-user", message });
  await adapter.sendPrivateMsg({ user_id: "openid-user", message });

  assert.equal(client.uploadC2CMedia.count, 1);
  assert.equal(client.sendC2CMediaMessage.count, 2);
});

test("媒体发送失败时清除缓存并重新上传重试一次", async () => {
  const { adapter, client, calls } = createAdapter({ mediaSendFailsOnce: true });

  const data = await adapter.sendPrivateMsg({
    user_id: "openid-user",
    message: [{ type: "image", data: { url: "https://cdn.example.com/e.png" } }],
  });

  assert.deepEqual(calls.map((call) => call.method), [
    "uploadC2CMedia",
    "sendC2CMediaMessage",
    "uploadC2CMedia",
    "sendC2CMediaMessage",
  ]);
  assert.equal(typeof data?.message_id, "number");
  assert.equal(client.sendC2CMediaMessage.count, 2);
});

test("全部发送失败时返回 null", async () => {
  const { adapter } = createAdapter({ uploadFails: true, textSendFails: true });

  const data = await adapter.sendPrivateMsg({
    user_id: "openid-user",
    message: [{ type: "image", data: { url: "https://cdn.example.com/f.png" } }],
  });

  assert.equal(data, null);
});

interface StubOptions {
  uploadFails?: boolean;
  mediaSendFailsOnce?: boolean;
  textSendFails?: boolean;
  imageFallbackText?: string;
}

function createAdapter(options: StubOptions = {}) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const record = (method: string) => (...args: unknown[]) => {
    calls.push({ method, args });
  };

  let mediaSendAttempts = 0;
  const client = {
    sendC2CMessage: counted(record("sendC2CMessage"), () => {
      if (options.textSendFails) throw new Error("text send failed");
      return { id: "text-msg-id" };
    }),
    sendGroupMessage: counted(record("sendGroupMessage"), () => {
      if (options.textSendFails) throw new Error("text send failed");
      return { id: "group-text-msg-id" };
    }),
    uploadC2CMedia: counted(record("uploadC2CMedia"), () => {
      if (options.uploadFails) throw new Error("upload failed");
      return { fileInfo: "FILEINFO-stub", ttlSeconds: 0 };
    }),
    uploadGroupMedia: counted(record("uploadGroupMedia"), () => {
      if (options.uploadFails) throw new Error("upload failed");
      return { fileInfo: "FILEINFO-stub", ttlSeconds: 0 };
    }),
    sendC2CMediaMessage: counted(record("sendC2CMediaMessage"), () => {
      mediaSendAttempts += 1;
      if (options.mediaSendFailsOnce && mediaSendAttempts === 1) throw new Error("media send failed");
      return { id: `media-msg-id-${mediaSendAttempts}` };
    }),
    sendGroupMediaMessage: counted(record("sendGroupMediaMessage"), () => {
      mediaSendAttempts += 1;
      if (options.mediaSendFailsOnce && mediaSendAttempts === 1) throw new Error("media send failed");
      return { id: `group-media-msg-id-${mediaSendAttempts}` };
    }),
  };

  const adapter = createQQBotToOneBot11Adapter({
    appId: "appid",
    appSecret: "secret",
    port: 0,
    imageFallbackText: options.imageFallbackText ?? "（图片发送失败）",
    onEvent: async () => {},
    logger: noopLogger,
  });
  (adapter as any).client = client;

  return { adapter, calls, client };
}

function counted(recordCall: (...args: unknown[]) => void, impl: (...args: unknown[]) => unknown) {
  let count = 0;
  const fn = (...args: unknown[]) => {
    count += 1;
    recordCall(...args);
    return impl(...args);
  };
  Object.defineProperty(fn, "count", { get: () => count });
  return fn;
}

const noopLogger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};
