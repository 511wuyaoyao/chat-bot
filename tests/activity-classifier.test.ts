/** 验证本地应用分类器可以识别典型游戏路径。 */

import test from "node:test";
import assert from "node:assert/strict";
import { classifyProcess } from "../src/tools/activity_tools/app-classifier";

test("Steam 游戏路径识别为 gaming", () => {
  const identity = classifyProcess({
    observedAt: "2026-12-19T10:00:00Z", executable: "eldenring.exe",
    path: "D:\\Steam\\steamapps\\common\\ELDEN RING\\Game\\eldenring.exe",
    windowTitle: "ELDEN RING", isForeground: true, inputActive: true,
  });
  assert.equal(identity?.category, "gaming");
  assert.equal(identity?.handling, "recordable");
});
