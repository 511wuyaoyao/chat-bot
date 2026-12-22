/**
 * 测试 Config 页模型配置分组规则已落到后端字段定义。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const CONFIG_MANAGER_FILE = path.resolve(process.cwd(), "src/frontend/config-manager.ts");
const source = fs.readFileSync(CONFIG_MANAGER_FILE, "utf-8");

test("模型配置统一进入 Model 分组并带子分组", () => {
  assert.match(source, /\{\s*id:\s*"model",\s*label:\s*"Model"\s*\}/);
  assert.doesNotMatch(source, /\{\s*id:\s*"models",\s*label:\s*"Model Overrides"\s*\}/);
  assert.match(source, /key:\s*"DEEPSEEK_MODEL"[\s\S]*group:\s*"model"[\s\S]*section:\s*"modelCommon"/);
  assert.match(source, /key:\s*"AGENT_THINK_MODE"[\s\S]*group:\s*"model"[\s\S]*section:\s*"modelCommon"/);
  assert.match(source, /modelField\("MAIN_MODEL",\s*"Main model",\s*"modelMain"/);
  assert.match(source, /modelField\("TOPIC_MODEL",\s*"Topic model",\s*"modelTopic"/);
  assert.match(source, /modelField\("EXEC_MODEL",\s*"Exec model",\s*"modelExec"/);
});
