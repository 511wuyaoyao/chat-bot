# health_tools

`get_activity_timeline` 与周历共用 `expandDisplayOccurrences`。已校准的定时日程按实际时间和原时长进入查询范围，并保留计划时间和精度。定时任务有实际时间时按该时刻定位并保留原截止时间，否则按截止时间定位。

把日程实例与小米运动健康观测放在同一个查询结果中，供 Agent 自行解释用户可能在做什么。日程、任务、日期标记始终保留各自来源；睡眠和正式运动在同步成功后还会写入 Record，来源为设备观测、状态为已确认，同时保留观测证据与近似时间精度。步数与有效站立只作为连续观测证据，不逐条写入生活事件。

- `get-activity-timeline.ts`：注册 `get_activity_timeline`，默认查询今天，也支持最长七天的自定义时段。
- `timeline.ts`：展开 Event、Task、Marker 的实际实例，按查询时段筛选和排序。
- `health-store.ts`：只读接入 [mihealth-api](https://github.com/Aaron-gx/mihealth-api) 同步的 SQLite `dedup` 表，提取睡眠、运动、半小时步数及 `valid_stand` 起止时段记录；站立记录只表示该时段有有效站立证据。
- `record-sync.ts`：同步成功后扫描 SQLite 中的睡眠与正式运动，以 `mihealth:<family>:<key>:<ts>` 为稳定来源键，分别填写 Record 的 `category=sleep/exercise` 并批量创建或更新；重复同步不重复创建，旧待确认记录升级为已确认，已否定记录保持原状态。
- `sync.ts` 在启动时和之后每 5 分钟运行一次 `scripts/mihealth-sync.py <personId> --watch`。同一用户串行执行，积压时加快续读，失败退避 30 分钟。工具查询只读本地数据，不执行每日全量任务。
- `inbox.ts` 对比本地睡眠和运动快照。首次导入已有数据时静默写入 Record，以后新增睡眠结束 60 分钟内、运动结束 30 分钟内，可通过主 Agent Trigger 主动回复。只设置 `forceSilent: false`。重复、已否定、过期、同来源修正和步数变化不唤醒模型。
- `watch_seen`、`watch_pending` 和 `hk_alert` 在同一个 SQLite 事务记录差异、待写入 Record 和待触发项。重启恢复未处理项，推理开始后不重跑。

## 使用

使用 `data/<personId>/config/mihealth.json` 中的 account、password 及已有会话，enabled 为 false 可停用。无需开放平台账号或公网回调。安装 [mihealth-api](https://github.com/Aaron-gx/mihealth-api) 到 `tools/mihealth-api`，在其 .venv 创建 Python 虚拟环境，依赖可安装到同级 .deps。凭据仅供本机同步。

每轮分别从上次 fitness、sport 游标向后读取。没有游标时先获取当前水位，再补拉最近 48 小时的睡眠、步数、有效站立或运动。每页先写入记录，再保存非零游标，末页也处理。设备未上传和上游增量遗漏会造成延迟或缺失。必要时可手动执行 `--quick` 补拉近期数据，下次检查时对账。

## 增量实测

已有账号首次追赶旧游标返回 990 条健康数据、8 条运动数据，耗时约 6.9 秒。随后两类均返回 0 条，耗时约 0.84 秒。这是两次独立的脚本实测，不含手环上传和模型推理。

## 旧版轮询实测耗时（仅供历史对照）

2026-10-17 在已登录、已有本地数据库且可访问小米云端的环境中做了一次成功实测：全类别增量同步从 20:47:28 到 20:53:23，用时 **5 分 54.7 秒**；单独执行 `mihealth-sync.py <personId> --quick` 用时约 **2.1 秒**；通过 `get_activity_timeline` 查询今天（包含快速补拉和本地时间线读取）用时约 **1.7 秒**。全类别耗时不包含首次建库后的历史回填。以上均为单次样本，不代表固定耗时；网络、云端响应、分页数量和认证续期会影响结果。

分钟步数按半小时汇总，返回采样数和步数，由 Agent 结合采样覆盖和日程判断活动程度。没有记录的时段是未知，不能据此确认久坐。运动强度仅表示身体活动强度，不代表认知负担或精力余量。
