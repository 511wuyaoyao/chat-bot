// 用隔离浏览器验证网页焦点桥接；原生键盘和中文输入法仍需桌面实测。
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  });
  try {
    const page = await browser.newPage();
    await page.setContent('<input id=a><input id=b type=number><input id=r readonly><textarea id=t></textarea><button id=outside>Done</button>');
    await page.evaluate(() => {
      window.messages = [];
      window.chrome = { webview: { postMessage: (message) => window.messages.push(message) } };
    });
    await page.addScriptTag({ path: path.join(__dirname, '../source/src/Lively/Lively.Player.WebView2/DesktopKeyboardBridge.js') });
    await page.locator('#a').evaluate((element) => element.focus());
    assert.equal(await page.evaluate(() => window.messages.length), 0);
    await page.locator('#outside').click();
    await page.locator('#a').click();
    assert.equal(await page.evaluate(() => window.messages.at(-1).editing), true);
    await page.locator('#b').click();
    assert.equal(await page.evaluate(() => window.messages.length), 1);
    await page.locator('#outside').click();
    await page.waitForFunction(() => window.messages.at(-1).editing === false);
    await page.locator('#r').click();
    assert.equal(await page.evaluate(() => window.messages.length), 2);
    await page.locator('#t').click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.messages.at(-1).editing === false);
    process.stdout.write('PASS: autofocus guard, field switch, readonly guard and blur/Esc release\n');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  process.stderr.write(String(error) + '\n');
  process.exitCode = 1;
});
