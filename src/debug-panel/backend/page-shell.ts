/**
 * Frontend React 应用 HTML 外壳。
 */

import { DEBUG_PANEL_ASSET_URLS } from "../contracts/output";

export function debugPageShell(development = false): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Schedule</title>
  ${development ? "" : `<link rel="stylesheet" href="${DEBUG_PANEL_ASSET_URLS.styles}" />`}
</head>
<body>
  <div id="root"></div>
  <script type="module" src="${development ? "/main.tsx" : DEBUG_PANEL_ASSET_URLS.script}"></script>
</body>
</html>`;
}
