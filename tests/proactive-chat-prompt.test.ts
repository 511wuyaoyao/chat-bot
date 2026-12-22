/**
 * 验证主动对话提示词：包含人类可读信息与补充说明，不泄漏任何内部 ID、字段名或状态枚举。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { buildProactiveChatPrompt } from "../src/prompt/main-agent";

const INTERNAL_TOKENS = ["evt_", "tsk_", "mkr_", "dlv_", "occurrenceId", "deliveryId", "proactiveChat", "scheduledAt", "ownerType", "status"];

test("任务提示词带标题、时间、紧急程度与补充说明", () => {
  const prompt = buildProactiveChatPrompt({
    ownerType: "task",
    title: "交房租",
    scheduledAt: "2026-10-15 09:00",
    urgency: "优先",
    description: "提醒我转账，并问一句是否需要我帮记账",
  });

  assert.ok(prompt.includes("定时主动对话触发：下面这条任务刚到点"));
  assert.ok(prompt.includes("任务：交房租"));
  assert.ok(prompt.includes("时间：10月15日 星期四 09:00"));
  assert.ok(prompt.includes("紧急程度：优先"));
  assert.ok(prompt.includes("补充说明（本次开口的方向与内容指引）：提醒我转账，并问一句是否需要我帮记账"));
  assert.ok(prompt.includes("1. 需要的话先调用工具做准备"));
});

test("紧急程度为正常时不输出该行", () => {
  const prompt = buildProactiveChatPrompt({
    ownerType: "event",
    title: "周会",
    scheduledAt: "2026-10-15 10:00",
    urgency: "正常",
  });

  assert.ok(prompt.includes("日程：周会"));
  assert.equal(prompt.includes("紧急程度"), false);
});

test("date-only 时间显示为全天", () => {
  const prompt = buildProactiveChatPrompt({
    ownerType: "marker",
    title: "生日",
    scheduledAt: "2026-10-15",
    urgency: "正常",
    description: "祝妈妈生日快乐",
  });

  assert.ok(prompt.includes("日期标记：生日"));
  assert.ok(prompt.includes("时间：10月15日 星期四（全天）"));
});

test("description 缺失时用 sourceText 截 120 字兜底", () => {
  const sourceText = "甲".repeat(200);
  const prompt = buildProactiveChatPrompt({
    ownerType: "marker",
    title: "发薪日",
    scheduledAt: "2026-10-15",
    urgency: "正常",
    sourceText,
  });

  assert.ok(prompt.includes("甲".repeat(120)));
  assert.equal(prompt.includes("甲".repeat(121)), false);
});

test("两者都缺失时不输出补充说明行", () => {
  const prompt = buildProactiveChatPrompt({
    ownerType: "task",
    title: "无说明",
    scheduledAt: "2026-10-15 09:00",
    urgency: "正常",
  });

  assert.equal(prompt.includes("补充说明（本次开口的方向与内容指引）"), false);
});

test("提示词不泄漏内部标识与字段名", () => {
  const prompt = buildProactiveChatPrompt({
    ownerType: "event",
    title: "交房租",
    scheduledAt: "2026-10-15 09:00",
    urgency: "紧急",
    description: "提醒我转账",
    sourceText: "tsk_abc123 之类的原始文本",
  });

  for (const token of INTERNAL_TOKENS) {
    assert.equal(prompt.includes(token), false, `提示词不应包含 ${token}`);
  }
});
