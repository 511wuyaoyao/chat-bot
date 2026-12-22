# utils

`logger.rollingDay` 在独立目录按小时追加 JSONL，启动时清理过期事件，并按到期时间安排单次清理。与常规 Bot 日志分开保留。

`data-change.ts` 提供同一进程内的数据变更订阅。通知仅含用户和数据范围，订阅方从存储读取最新状态。

通用工具模块。

- `logger.ts` — 控制台 + 文件双通道日志，按天轮转，自动清理旧文件
- `time-utils.ts` — 时间工具（nowLocal、shiftDateKey、shiftProjectMinutes 等）
- `fuzzy-match.ts` — 模糊匹配工具
- `schedule-parser/` — 纯计算的时间规则展开模块，被前端日历与交付生成共用
- `input.ts` / `output.ts` — 声明本目录的外部依赖与公开能力
