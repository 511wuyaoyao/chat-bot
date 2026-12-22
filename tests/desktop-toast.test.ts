/** 验证 Windows 通知管道跨代码页传输中文、按钮符号与换行。 */
import assert from "node:assert/strict";
import test from "node:test";
import { encodeToastCommand } from "../src/scheduler/desktop-notifier";
import { CALENDAR_MESSAGES as labels } from "../src/messages";

test("通知以单行 ASCII JSON 发送，在中文代码页读取后仍可还原", () => {
  const command = {
    Key: "fixture:delivery",
    Title: labels.deliveryDue,
    Body: labels.desktopDeliveryBody(labels.event, '训练 "俯卧撑" 💪', "19:11"),
    CompleteLabel: labels.desktopDeliveryComplete,
    DismissLabel: labels.desktopDeliveryDismiss,
  };
  const line = encodeToastCommand(command);
  assert.match(line, /^[\x20-\x7e]+\n$/);
  assert.deepEqual(JSON.parse(new TextDecoder("gbk").decode(Buffer.from(line))), command);
});
