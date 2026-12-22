/**
 * 本地前端 HTTP 服务。
 * 提供 React 面板静态资源、可选 Vite 热更新和本地 JSON API，只监听 127.0.0.1。
 */

import express from "express";
import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import type { ViteDevServer } from "vite/dist/node/index";
import { config } from "../../config/output";
import { CALENDAR_MESSAGES, DELIVERY_MESSAGES, FRONTEND_MESSAGES } from "../../messages";
import { logger, onDataChange } from "../../utils/output";
import { DEBUG_PANEL_ROUTE } from "../contracts/output";
import { clearDebugTraces, debugTraceStoreStats, getDebugTrace, listDebugTraces } from "./trace-store";
import { debugPage } from "./page";
import { debugPageShell } from "./page-shell";
import { getDebugSessionDetail, listDebugSessions } from "./session-browser";
import { changeHomeDelivery, completeHomeDelivery, getScheduleSnapshot, setHomeDeliveryCompletion } from "./schedule-browser";
import { getHomeStatistics } from "./statistics-browser";
import { getScheduleSettings, patchScheduleSettings } from "./schedule-settings";
import { debugDetailCache } from "./detail-cache";
import { createFrontendPreferenceStore } from "./frontend-preferences";
import {
  getDebugConfigState,
  patchDebugConfig,
  registerAccessReloadHook,
  registerHeartbeatReloadHook,
  registerPlatformReloadHook,
} from "./config-manager";

export interface DebugServerOptions {
  onPlatformReload?: () => void;
  onAccessReload?: () => void;
  onHeartbeatReload?: () => void;
}

export function startDebugServer(options: DebugServerOptions = {}): (() => void) | null {
  if (!config.debug.enabled) return null;
  const unregisterPlatformReload = options.onPlatformReload
    ? registerPlatformReloadHook(options.onPlatformReload)
    : null;
  const unregisterAccessReload = options.onAccessReload
    ? registerAccessReloadHook(options.onAccessReload)
    : null;
  const unregisterHeartbeatReload = options.onHeartbeatReload
    ? registerHeartbeatReloadHook(options.onHeartbeatReload)
    : null;

  const app = express();
  const server = createServer(app);
  const hotReload = config.debug.frontendHotReload;
  let stopped = false;
  let vite: ViteDevServer | undefined;
  // 仅开发模式加载 ESM 包，避免修改项目现有 CommonJS 模块解析策略。
  const vitePackage = "vite";
  const viteReady = hotReload ? import(vitePackage).then(async (module: typeof import("vite/dist/node/index")) => {
    const createViteServer = module.createServer;
    const instance = await createViteServer({
      configFile: path.resolve(process.cwd(), "vite.debug.config.ts"),
      appType: "custom",
      server: {
        middlewareMode: true,
        hmr: { server },
        host: "127.0.0.1",
        fs: { allow: [path.resolve(process.cwd(), "src"), path.resolve(process.cwd(), "node_modules")] },
      },
      customLogger: {
        hasWarned: false,
        info: (message) => logger.info(message),
        warn: (message) => logger.warn(message),
        warnOnce: (message) => logger.warn(message),
        error: (message) => logger.error(message),
        clearScreen: () => {},
        hasErrorLogged: () => false,
      },
    });
    if (stopped) { await instance.close(); return; }
    vite = instance;
    return instance;
  }).catch((error: unknown) => {
    logger.error(`Frontend HMR 启动失败：${String(error)}`);
    return undefined;
  }) : Promise.resolve(undefined);
  app.use(express.json({ limit: "20mb" }));
  const preferences = createFrontendPreferenceStore(path.resolve(process.cwd(), "data/frontend-preferences.json"));
  app.get(`${DEBUG_PANEL_ROUTE}/preferences`, (_req, res, next) => {
    try { res.set("Cache-Control", "no-store").json(preferences.read()); }
    catch (error) { next(error); }
  });
  app.patch(`${DEBUG_PANEL_ROUTE}/preferences`, (req, res) => {
    try {
      res.json(preferences.update(req.body.values, req.body.initialize === true));
    } catch (error) {
      logger.error(`Frontend preferences: ${String(error)}`);
      res.status(error instanceof TypeError ? 400 : 500).json({ error: CALENDAR_MESSAGES.preferencesFailed });
    }
  });

  app.get(DEBUG_PANEL_ROUTE, async (req, res, next) => {
    try {
      res.set("Cache-Control", "no-store");
      if (!hotReload) { res.type("html").send(debugPage()); return; }
      const instance = await viteReady;
      if (!instance) { res.status(503).send(FRONTEND_MESSAGES.unavailable); return; }
      res.type("html").send(await instance.transformIndexHtml(req.originalUrl, debugPageShell(true)));
    } catch (error) { next(error); }
  });

  app.get(`${DEBUG_PANEL_ROUTE}/assets/styles.css`, (_req, res) => {
    sendFrontendAsset(res, "styles.css", "css");
  });

  app.get(`${DEBUG_PANEL_ROUTE}/assets/client.js`, (_req, res) => {
    sendFrontendAsset(res, "client.js", "application/javascript");
  });

  app.get(`${DEBUG_PANEL_ROUTE}/traces`, (_req, res) => {
    res.json(listDebugTraces());
  });

  app.get(`${DEBUG_PANEL_ROUTE}/traces/:id`, (req, res) => {
    const trace = getDebugTrace(req.params.id);
    if (!trace) {
      res.status(404).json({ error: "trace not found" });
      return;
    }
    res.json(trace);
  });

  app.delete(`${DEBUG_PANEL_ROUTE}/traces`, (_req, res) => {
    clearDebugTraces();
    res.json({ success: true });
  });

  app.get(`${DEBUG_PANEL_ROUTE}/sessions`, (_req, res) => {
    res.json(listDebugSessions());
  });

  app.get(`${DEBUG_PANEL_ROUTE}/sessions/:personId/:sessionId/:actor`, (req, res) => {
    const detail = getDebugSessionDetail(
      req.params.personId,
      req.params.sessionId,
      req.params.actor
    );
    if (!detail) {
      res.status(404).json({ error: "session context not found" });
      return;
    }
    res.json(detail);
  });

  app.get(`${DEBUG_PANEL_ROUTE}/cache`, (_req, res) => {
    res.json({
      detail: debugDetailCache.stats(),
      trace: debugTraceStoreStats(),
    });
  });

  app.get(`${DEBUG_PANEL_ROUTE}/status`, (_req, res) => {
    const traceStats = debugTraceStoreStats();
    res.json({
      adapter: config.platform.adapter,
      uptimeSeconds: Math.round(process.uptime()),
      memoryRss: process.memoryUsage().rss,
      traceCount: traceStats.itemCount,
      trace: traceStats,
      detailCache: debugDetailCache.stats(),
    });
  });

  // 只推送失效范围。合并同一轮同步写入及交付对账，页面再读取最新快照。
  const streams = new Set<express.Response>();
  app.get(`${DEBUG_PANEL_ROUTE}/schedule/changes`, (req, res) => {
    const userId = req.query.personId;
    if (typeof userId !== "string" || (userId && !/^[A-Za-z0-9_-]+$/.test(userId))) {
      res.status(400).json({ error: DELIVERY_MESSAGES.invalidUser });
      return;
    }
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no" });
    streams.add(res);
    res.write(": connected\n\n");
    let pending: ReturnType<typeof setImmediate> | undefined;
    const areas = new Set<string>();
    const unsubscribe = onDataChange((id, area) => {
      // 空日历尚未选中用户，仅提示重新查询默认快照，不下发其他用户信息。
      if (userId && id !== undefined && id !== userId) return;
      areas.add(area);
      pending ??= setImmediate(() => {
        pending = undefined;
        if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify([...areas])}\n\n`);
        areas.clear();
      });
    });
    res.once("close", () => {
      unsubscribe();
      if (pending) clearImmediate(pending);
      streams.delete(res);
    });
  });

  app.get(`${DEBUG_PANEL_ROUTE}/schedule`, (req, res) => {
    const personId = typeof req.query.personId === "string" ? req.query.personId : undefined;
    const deliveryStart = typeof req.query.deliveryStart === "string" ? req.query.deliveryStart : undefined;
    const deliveryEnd = typeof req.query.deliveryEnd === "string" ? req.query.deliveryEnd : undefined;
    const pastDays = typeof req.query.pastDays === "string" ? Number(req.query.pastDays) : undefined;
    const futureDays = typeof req.query.futureDays === "string" ? Number(req.query.futureDays) : undefined;
    res.json(getScheduleSnapshot(personId, { start: deliveryStart, end: deliveryEnd, pastDays, futureDays }));
  });

  app.get(`${DEBUG_PANEL_ROUTE}/statistics`, (req, res) => {
    const personId = typeof req.query.personId === "string" ? req.query.personId : "";
    if (!/^[A-Za-z0-9_-]+$/.test(personId)) {
      res.status(400).json({ error: DELIVERY_MESSAGES.invalidUser });
      return;
    }
    res.json(getHomeStatistics(personId));
  });

  app.post(`${DEBUG_PANEL_ROUTE}/deliveries/complete`, (req, res) => {
    const personId = typeof req.body?.personId === "string" ? req.body.personId : "";
    const deliveryId = typeof req.body?.deliveryId === "string" ? req.body.deliveryId : "";
    if (!personId) {
      res.status(400).json({ success: false, error: DELIVERY_MESSAGES.invalidUser });
      return;
    }
    if (!deliveryId) {
      res.status(400).json({ success: false, error: DELIVERY_MESSAGES.invalidDeliveryId });
      return;
    }
    const result = completeHomeDelivery(personId, deliveryId);
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post(`${DEBUG_PANEL_ROUTE}/deliveries/action`, (req, res) => {
    const { personId, deliveryId, action, target } = req.body ?? {};
    if (typeof personId !== "string" || !/^[A-Za-z0-9_-]+$/.test(personId)
      || typeof deliveryId !== "string" || !deliveryId
      || (action !== "postpone" && action !== "finishSeries" && action !== "mark_incomplete")
      || (action === "postpone" && typeof target !== "string")) {
      res.status(400).json({ success: false, error: DELIVERY_MESSAGES.invalidBody });
      return;
    }
    const result = changeHomeDelivery(personId, deliveryId, action, target);
    res.status(result.success ? 200 : 400).json(result);
  });

  app.post(`${DEBUG_PANEL_ROUTE}/deliveries/completion`, (req, res) => {
    const personId = typeof req.body?.personId === "string" ? req.body.personId : "";
    const deliveryId = typeof req.body?.deliveryId === "string" ? req.body.deliveryId : "";
    const completed = req.body?.completed;
    if (!personId || !deliveryId || typeof completed !== "boolean") {
      res.status(400).json({ success: false, error: DELIVERY_MESSAGES.invalidCompletionBody });
      return;
    }
    const result = setHomeDeliveryCompletion(personId, deliveryId, completed);
    res.status(result.success ? 200 : 400).json(result);
  });

  app.get(`${DEBUG_PANEL_ROUTE}/schedule/settings`, (_req, res) => {
    res.json(getScheduleSettings());
  });

  app.patch(`${DEBUG_PANEL_ROUTE}/schedule/settings`, (req, res) => {
    const values = req.body?.values;
    if (!values || typeof values !== "object" || Array.isArray(values)) {
      res.status(400).json({ success: false, errors: { _global: DELIVERY_MESSAGES.invalidBody } });
      return;
    }
    const result = patchScheduleSettings(values as Record<string, unknown>);
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.get(`${DEBUG_PANEL_ROUTE}/config`, (_req, res) => {
    res.json(getDebugConfigState());
  });

  app.patch(`${DEBUG_PANEL_ROUTE}/config`, (req, res) => {
    const values = req.body?.values;
    if (!values || typeof values !== "object" || Array.isArray(values)) {
      res.status(400).json({ success: false, errors: { _global: "请求体必须包含 values 对象" } });
      return;
    }

    const result = patchDebugConfig(values as Record<string, unknown>);
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  if (hotReload) {
    // API 路由优先，剩余请求交给 Vite 提供源码、依赖与热更新客户端。
    app.use(async (req, res, next) => {
      try {
        const instance = await viteReady;
        if (!instance) { res.status(503).send(FRONTEND_MESSAGES.unavailable); return; }
        instance.middlewares(req, res, next);
      } catch (error) { next(error); }
    });
  }

  server.listen(config.debug.port, "127.0.0.1", () => {
    logger.info(`Frontend dashboard 已启动：http://127.0.0.1:${config.debug.port}${DEBUG_PANEL_ROUTE}`);
  });

  return () => {
    stopped = true;
    unregisterPlatformReload?.();
    unregisterAccessReload?.();
    unregisterHeartbeatReload?.();
    for (const stream of streams) stream.end();
    server.close();
    void vite?.close().catch((error: unknown) => logger.error(`Frontend HMR 关闭失败：${String(error)}`));
  };
}

function sendFrontendAsset(res: express.Response, filename: string, contentType: string): void {
  const assetPath = path.resolve(process.cwd(), "dist", "debug", "frontend", "assets", filename);
  if (!assetPath.startsWith(path.resolve(process.cwd()) + path.sep) || !fs.existsSync(assetPath)) {
    res
      .status(503)
      .type("text")
      .send("Frontend assets are missing. Run npm run build first.");
    return;
  }
  // 前端资源禁用缓存：本地开发时每次刷新都拿到最新构建，避免旧 bundle 被沿用
  res.type(contentType).set("Cache-Control", "no-store").sendFile(assetPath, { cacheControl: false });
}
