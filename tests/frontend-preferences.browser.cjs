// 用两个独立浏览器存储验证网页迁移和桌面同步；拦截偏好 API，不写真实用户配置。
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
  try {
    let stored = null;
    let saves = 0;
    let failNextSave = false;
    const create = async desktop => {
      const context = await browser.newContext();
      await context.addInitScript(desktop => {
        if (desktop) {
          window.chrome = { ...window.chrome, webview: { postMessage() {} } };
          localStorage.setItem('calendar-preferences-v1', JSON.stringify({ soundVolume: 1 }));
        } else {
          localStorage.setItem('calendar-preferences-v1', JSON.stringify({ soundVolume: 83, occurrenceFontSize: 17, overduePalette: { surface: { h: 45, s: 8, l: 25 }, title: { h: 45, s: 12, l: 88 } } }));
          localStorage.setItem('calendar-overdue-palette-version', '2');
          localStorage.setItem('calendar-daily-panel-width-v2', '530');
        }
      }, desktop);
      await context.route('**/frontend/preferences', async route => {
        const request = route.request();
        if (request.method() === 'PATCH') {
          const { values, initialize } = request.postDataJSON();
          if (!initialize && failNextSave) {
            failNextSave = false;
            await route.fulfill({ status: 500, json: { error: 'test failure' } });
            return;
          }
          if (!initialize || !stored) { stored = { ...stored, ...values }; saves++; }
        }
        await route.fulfill({ json: { values: stored } });
      });
      const page = await context.newPage();
      await page.goto('http://127.0.0.1:3457/frontend');
      return page;
    };
    const desktop = await create(true);
    await desktop.getByRole('status').filter({ hasText: '迁移' }).waitFor();
    assert.equal(stored, null);
    const web = await create(false);
    await web.waitForFunction(() => !document.querySelector('[role=status]'));
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.equal(stored.soundVolume, 83);
    assert.equal(stored.dailyPanelWidth, 530);
    await desktop.waitForFunction(() => getComputedStyle(document.querySelector('.home-page')).getPropertyValue('--occurrence-font-size').trim() === '17px');
    const initialSaves = saves;
    stored = { ...stored, occurrenceFontSize: 18, soundVolume: 62 };
    for (const page of [web, desktop]) {
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.home-page')).getPropertyValue('--occurrence-font-size').trim() === '18px');
    }
    assert.equal(saves, initialSaves, '读回服务端配置不得反向重复保存');
    failNextSave = true;
    await web.getByRole('separator').focus();
    await web.keyboard.press('ArrowLeft');
    for (let retry = 0; retry < 40 && saves === initialSaves; retry++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(saves > initialSaves, '保存失败后自动重试');
    assert.notEqual(stored.dailyPanelWidth, 530);
    assert.equal(stored.soundVolume, 62, '只写入变更字段，不覆盖其他客户端的设置');
    await desktop.waitForFunction(width => Number(document.querySelector('[role=separator]').getAttribute('aria-valuenow')) === width, stored.dailyPanelWidth);
    process.stdout.write('PASS: web-only migration, desktop refresh, edit sync, failed-save retry and field merge\n');
  } finally { await browser.close(); }
})().catch(error => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; });
