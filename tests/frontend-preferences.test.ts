// 验证项目内偏好的迁移保护、局部合并、文件持久化与非法输入保护。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFrontendPreferenceStore } from "../src/debug-panel/backend/frontend-preferences";

test("普通网页首次迁移后，旧客户端不能覆盖初始化值，局部修改互不覆盖", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "frontend-preferences-"));
  try {
    const filename = path.join(directory, "nested/preferences.json");
    const web = createFrontendPreferenceStore(filename);
    const desktop = createFrontendPreferenceStore(filename);
    assert.equal(web.read().values, null);
    assert.throws(() => desktop.update({ soundVolume: 20 }));
    web.update({ soundVolume: 70, dailyPanelWidth: 500 }, true);
    desktop.update({ soundVolume: 10 }, true);
    assert.equal(desktop.read().values?.soundVolume, 70);
    web.update({ soundVolume: 80 });
    desktop.update({ dailyPanelWidth: 600 });
    assert.deepEqual(web.read().values, { soundVolume: 80, dailyPanelWidth: 600 });
    assert.deepEqual(JSON.parse(fs.readFileSync(filename, "utf8")), web.read());
    for (const invalid of [{ soundVolume: 101 }, { arbitrary: 1 }, { soundEnabled: "true" }, { overduePalette: {} }]) {
      assert.throws(() => web.update(invalid));
    }
    assert.deepEqual(web.read().values, { soundVolume: 80, dailyPanelWidth: 600 });
    fs.writeFileSync(filename, "broken", "utf8");
    assert.throws(() => web.update({ soundVolume: 50 }));
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
