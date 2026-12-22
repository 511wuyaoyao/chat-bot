# debug-panel/backend

日历快照保留实际定位时间和精度。交付设置支持单独更新 Agent 合并等待分钟数。

逾期确认、详情完成切换和推迟统一使用日程领域的 `delivery-actions.ts`，操作来源为前端，成功后合并为主会话用户消息。

`POST /frontend/deliveries/action` 通过日程领域入口按交付 ID 推迟本次、结束整个周期或确认周期实例本次未完成，后端核对宿主与实例。

本目录承载调试面板的 Node.js 后端：启动本地 HTTP 服务、交付浏览器资源，并读取或修改调试数据。浏览器页面实现不属于本目录。

- `server.ts`：HTTP 路由和服务生命周期。
- `frontend-preferences.ts`：`GET/PATCH /frontend/preferences` 共用界面偏好，原子写入项目 `data/frontend-preferences.json`；仅首次初始化接受完整迁移，之后按字段合并。缺失文件不初始化，损坏文件报错而不覆盖。网页和桌面不再分别保存偏好。
- `DEBUG_FRONTEND_HOT_RELOAD=true` 时在同一 HTTP 服务挂载 Vite 中间件，API 路由优先，`/frontend` 输出 React Refresh / HMR 页面；关闭时继续交付构建产物。启动失败返回 503 并记录日志，停服时关闭 Vite watcher 和 WebSocket。该开关保存后需重启服务。
- `page.ts`、`page-shell.ts`：单页应用 HTML 外壳。
- `trace-store.ts`：Trace 内存与文件存储；新时间戳使用带 `Z` 的 UTC ISO 格式。
- `session-browser.ts`：Session 只读浏览；有效消息计数从最近的 checkpoint 摘要开始，保留摘要本身，并排除逻辑删除消息。
- `/frontend/schedule/changes` 通过 SSE 推送本用户发生变化的数据范围，同一轮写入合并发送，连接关闭时取消订阅。
- `schedule-browser.ts`：Home 日历页的 Event / Task / Marker JSON 只读浏览；Record 经领域边界读取 `schedule/life_record/records.json` 并兼容旧记录的行为类别；交付读取范围按前端所选过去/未来天数收敛到 3-60 天，同时向前覆盖宿主最早规则起点；通过 delivery 领域边界读取终极提醒、受理逾期卡片完成及弹窗完成状态双向切换；两种前端完成入口均同步非周期 Event / Task 的业务状态，周期宿主保持系列状态。
- `output.ts` 另公开 `setHomeDeliveryCompletion` 给后台 Windows Toast 的完成按钮，确保和日历详情使用同一条交付完成与宿主同步路径。
- `statistics-browser.ts`：从本地账本读取本月收支与最近七个上海自然日的收支，并按同一七天窗口裁剪已确认的睡眠、运动 Record 时长；财务与运动日均除以 7，睡眠只按有已确认记录的醒来日去重计算。账本读取不触发网络同步，单项不可用时不影响其他统计。
  同一快照还返回七个逐日值：运动跨午夜按每日交集分摊，睡眠归属醒来日，财务逐日查询本地账本；缺失与不可用以 `null` 表示。
- `schedule-settings.ts`：日程交付设置（生成窗口、合并等待时间）的 HTTP 读写包装与中文字段错误映射，实际存储在 delivery 领域。
- `config-manager.ts`：配置状态、写回和热更新钩子。
- `detail-cache.ts`：详情数据 LRU 缓存。
