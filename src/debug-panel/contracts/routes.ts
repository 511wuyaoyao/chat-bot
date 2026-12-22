/**
 * 调试面板前后端共享的路由契约。
 */

export const DEBUG_PANEL_ROUTE = "/frontend";

export const DEBUG_PANEL_ASSET_URLS = {
  script: `${DEBUG_PANEL_ROUTE}/assets/client.js`,
  styles: `${DEBUG_PANEL_ROUTE}/assets/styles.css`,
} as const;
