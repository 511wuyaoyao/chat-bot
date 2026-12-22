# 开发与验证

[文档中心](README.md) · [源码索引](../src/README.md) · [测试目录](../tests)

## 从症状找到修改点

| 变更 | 首先阅读 | 回归重点 |
| --- | --- | --- |
| 平台接入 | [适配器](../src/adapter/README.md)、[平台](../src/platform/README.md) | 身份隔离、引用消息、撤回、送达回执 |
| 模型上下文 | [Agent](../src/agent/README.md)、[注意力](../src/agent/attention/README.md) | 首轮、跨轮、压缩、强制静默 |
| 业务工具 | [工具实现](../src/tools/README.md)、[提示词](../src/prompt/README.md) | 参数校验、角色可见性、重复请求、错误返回 |
| 主动触发 | [Trigger](../src/router/trigger/README.md)、[调度](../src/scheduler/README.md) | 防抖、取消、无回执、重启恢复 |
| 管理页面 | [后端](../src/debug-panel/backend/README.md)、[前端](../src/debug-panel/frontend/README.md) | 快照、事件范围、切换用户和错误状态 |

## 做一次跨层改动

以给日历增加一个操作为例，先定义目标是周期规则还是单次交付。把合法状态转换和用户归属检查放进日程领域服务。聊天工具和网页接口复用该服务。写入成功后检查变化通知及日历日志，最后在另一个入口读回结果。给重复点击和已失效实例各加一个用例。

新增领域工具时，在 src/prompt/tools 下维护模型可见定义，在 src/tools 对应目录注册实现，检查角色选配和 Trigger 限制。先在变更说明中写出拟使用的提示词原文，避免只描述意图。

## 目录约定

从目标目录 README 向上读到 src。新增职责目录同时维护 README.md、input.ts、output.ts。输入登记在 input.ts，公开能力由 output.ts 表达。跨目录依赖使用目标的公开入口。适配器实现不反向引用平台层，路由层不依赖具体应用协议。

源码顶部用中文注释写明职责。可见文案集中到 src/messages.ts，配置由 src/config 组装，日志统一使用 logger。中文文件保持 UTF-8。职责、流向或约束变化时同步更新模块说明和本文档索引。

## 验证命令

在不含真实 env 和 data 的独立副本执行，避免测试访问个人账号。构建会输出 dist。

```powershell
npm ci
npm run build
npx tsx --test tests/qq-identity-config.test.ts tests/memory-data-engine.test.ts
npx tsx --test tests/delivery-boundaries.test.ts tests/message-reliability.test.ts
npx tsx --test tests/activity-classifier.test.ts tests/activity-recorder.test.ts
```

项目还定义了 `npm test`。核对实际发现的用例数，尤其是跨平台 glob、单独的 mjs 测试与浏览器测试。构建只验证编译和前端打包。真实平台回执、Windows 通知和外部服务需在已配置的环境另行验证。
