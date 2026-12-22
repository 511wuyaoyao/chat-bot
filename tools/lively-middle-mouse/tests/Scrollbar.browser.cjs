// 验证浏览器原生滚动条拖动，防止移动事件丢失按住按钮状态。
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
  });
  try {
    const page = await browser.newPage();
    await page.evaluate(() => {
      const area = document.createElement('div');
      area.id = 'area';
      area.style.cssText = 'width:200px;height:200px;overflow:scroll';
      const content = document.createElement('div');
      content.style.cssText = 'width:1000px;height:1000px';
      area.append(content);
      document.body.append(area);
      const style = document.createElement('style');
      style.textContent = '::-webkit-scrollbar{width:16px;height:16px}::-webkit-scrollbar-thumb{background:red}';
      document.head.append(style);
    });
    assert.equal(await page.locator('#area').evaluate(area => area.clientWidth), 184);
    const session = await page.context().newCDPSession(page);
    for (const horizontal of [false, true]) {
      const start = horizontal ? { x: 25, y: 200 } : { x: 200, y: 25 };
      const end = horizontal ? { x: 125, y: 200 } : { x: 200, y: 125 };
      await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...start, button: 'none', buttons: 0 });
      await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...end, button: 'left', buttons: 1, clickCount: 0 });
      await page.waitForFunction(horizontal => {
        const area = document.getElementById('area');
        return (horizontal ? area.scrollLeft : area.scrollTop) > 0;
      }, horizontal);
      await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', buttons: 0, clickCount: 1 });
    }
    process.stdout.write('PASS: vertical and horizontal native scrollbar drag\n');
  } finally {
    await browser.close();
  }
})().catch(error => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; });
