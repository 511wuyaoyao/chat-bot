/**
 * 验证同地址前端开发页面、API、WebSocket 热更新与生产模式回退。
 */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import WebSocket from "ws";
import { config } from "../src/config/output";
import { startDebugServer } from "../src/debug-panel/output";

test("同地址网页支持 HMR、API 并能回退构建模式", { timeout: 30000 }, async () => {
  const cwd = process.cwd();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "frontend-hmr-"));
  const original = { ...config.debug };
  let stop: (() => void) | null = null;
  let socket: WebSocket | undefined;
  try {
    await fs.writeFile(path.join(root, "vite.debug.config.ts"), `export default { root: ${JSON.stringify(root)}, appType: 'custom' };`);
    await fs.writeFile(path.join(root, "main.tsx"), "import './styles.css'; document.getElementById('root').textContent = 'HMR fixture';");
    await fs.writeFile(path.join(root, "styles.css"), "body { color: rgb(1, 2, 3); }");
    const probe = net.createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const port = (probe.address() as net.AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    process.chdir(root);
    Object.assign(config.debug, { enabled: true, port, frontendHotReload: true });
    stop = startDebugServer();
    const base = `http://127.0.0.1:${port}`;
    const html = await (await fetch(`${base}/frontend`)).text();
    assert.match(html, /@vite\/client/);
    assert.match(html, /\/main.tsx/);
    assert.doesNotMatch(html, /assets\/client.js/);
    assert.equal((await fetch(`${base}/frontend/status`)).status, 200);
    assert.equal((await fetch(`${base}/@vite/client`)).status, 200);
    const entry = await (await fetch(`${base}/main.tsx`)).text();
    assert.match(entry, /styles.css/);
    await fetch(`${base}/styles.css`);
    socket = new WebSocket(`ws://127.0.0.1:${port}`, "vite-hmr");
    await new Promise<void>((resolve, reject) => {
      socket!.on("message", (data) => { if (JSON.parse(String(data)).type === "connected") resolve(); });
      socket!.on("error", reject);
    });
    const update = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CSS HMR timeout")), 10000);
      socket!.on("message", (data) => {
        const payload = JSON.parse(String(data));
        if (payload.type === "update" && payload.updates.some((item: { path: string }) => item.path.includes("styles.css"))) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    await fs.writeFile(path.join(root, "styles.css"), "body { color: rgb(4, 5, 6); }");
    await update;
    socket.close();
    stop?.();
    stop = null;
    // 使用另一个端口避免关闭 WebSocket 期间旧端口仍被占用。
    config.debug.port = port + 1;
    config.debug.frontendHotReload = false;
    stop = startDebugServer();
    const production = await (await fetch(`http://127.0.0.1:${port + 1}/frontend`)).text();
    assert.match(production, /assets\/client.js/);
    assert.doesNotMatch(production, /@vite\/client/);
  } finally {
    socket?.terminate();
    stop?.();
    process.chdir(cwd);
    Object.assign(config.debug, original);
    await fs.rm(root, { recursive: true, force: true });
  }
});
