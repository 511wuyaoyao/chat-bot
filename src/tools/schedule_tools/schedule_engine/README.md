# schedule_engine

提醒任务引擎目录，负责提醒任务的 JSON 持久化、状态机、旧数据兼容、到期判断、未回应跟进和查询过滤。

## 职责

- `types.ts`：定义提醒状态、跟进策略、历史事件、查询条件和提醒条目结构。
- `schedule-engine.ts`：提供增删改查、状态迁移、重复规则计算、旧数据归一化和测试辅助入口。
- `checker.ts`：为每个 person 启动轮询器，把到期提醒和待回应跟进交给上层回调。

## 公开边界

`output.ts` 只导出轮询器的启动、停止入口，以及供回调使用的最小到期信息。`schedule-engine.ts` 的存储、状态机、查询函数与完整 `ScheduleEntry` 只供本目录内部使用，不经 `schedule_tools/output.ts` 暴露给其他业务目录。

## 状态边界

- 普通提醒触发后进入 `fired`，等待用户回应。
- 一次任务完成后进入 `done`，不会继续触发。
- 重复任务完成本轮后由引擎计算下一次 `triggerAt`，再回到 `pending`。
- `system_proactive` 是系统主动对话，保留自动排期，不参与普通提醒回应闭环。
  **该条目已在多 Agent 迭代停用**（`status: cancelled`，数据与 102 条历史保留），主动对话改由 Event / Task / Marker 的 `proactiveChat` 字段接管；回滚只需把 `status` 改回 `pending`（`enabled` 对这条不生效：`getDueSchedules` 对它走 `isDue` 特例，绕过 `isActive`）。
