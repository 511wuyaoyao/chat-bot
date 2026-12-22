# debug-panel

日历与统计快照通过 HTTP 读取，`/frontend/schedule/changes` 通过 SSE 推送需要更新的范围。

本目录是本地管理界面的领域入口，提供正式日历主页、交互设置与二级 Debug 工作区，并按运行环境拆分为后端、浏览器前端和共享契约。

界面偏好统一通过 `/frontend/preferences` 存在项目的 `data/frontend-preferences.json`，网页和壁纸共用。首次以普通网页旧偏好初始化，桌面旧偏好不得覆盖。

- `backend/`：Express 服务、静态资源交付、日程与统计读取、终极提醒完成状态切换接口、配置管理、Trace 与 Session 数据读取。
- `frontend/`：Vite 构建的 React 浏览器应用，包含 Home 周历及其下层统计界面、交互设置和 Debug 诊断页面，不依赖 Node.js 运行时能力。
- `contracts/`：前后端共同使用的路由常量与接口契约。

项目其他模块只能通过本目录的 `output.ts` 使用本地管理界面能力。页面仍挂载在 `/frontend`，原有 Debug API 保持不变。

网页与桌面壁纸共用该地址和所有 API；开启 `DEBUG_FRONTEND_HOT_RELOAD` 后由后端挂载 Vite 开发中间件，React / CSS 源码变更直接更新页面，不另建壁纸专用前端。开发资源只开放 `src/` 和 `node_modules/`，不向开发文件服务开放工作资料目录。
