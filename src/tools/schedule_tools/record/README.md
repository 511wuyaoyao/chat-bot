# record

记录写入成功后通知日历与统计视图刷新，不参与交付调度。

Record 是供模型推断用户行为的**时间段标记**。它和 Marker 在日历里都只起标记作用。Marker 标出某个日期或时点发生的事，Record 用开始和结束时间标出一段已经发生的活动。模型可以根据对话线索推断并标记这段活动，推断依据、时间精度和确认状态分别保存。

区分 Record 和 Delivery 时，看要表达的含义。比如用户在 17 点勾选了原定 13 点的训练，这次操作表达的是某次事项已完成，归对应的 Delivery 处理。若需要校准本次实际执行时间，也在该实例上处理。勾选时间本身无法证明活动的起止时间，不能据此自动创建或绑定 Record。这条规则适用于所有事项，与活动是否属于运动无关。

Record 不承担计划、完成、逾期或推迟等业务状态，不生成 Reminder 或 Delivery，不占用计划时段。时间段与其他条目重叠时，周历仅调整显示位置和宽度。已有设备同步可以提供独立的时间段观测，来源与模型推断分开记录。

- `types.ts`：持久化数据结构，分别保存行为类别、具体行为、发生时间、来源、证据和确认状态。
- `store.ts`：校验与 JSON 增删改查，数据位于 `data/<personId>/schedule/life_record/records.json`。
- `store.ts` 同时提供设备记录批量幂等写入：`sourceRef` 对应观测主键，重复同步更新原条目；旧的待确认设备记录升级为已确认，已否定条目不会被同步重新激活。
- `tools.ts`：`create_record`、`get_records`、`update_record`、`delete_record` 的 Agent 工具定义。
- 上级 `register-record-tools.ts` 将四个工具注册到全局工具目录。
- `input.ts` / `output.ts`：目录的外部依赖与公开能力边界。

`category` 是独立的必填枚举：`sleep`（睡眠）、`exercise`（正式运动）、`other`（其他已发生行为）；`activity` 仍是具体行为的自由文本名称。查询工具可直接按 `category` 筛选，设备同步按观测类型写入，旧记录读取时优先按设备 `sourceRef` 补齐类别，其余按已有行为名称兼容分类。

`occurredOn` 必须等于 `startAt` 的日期。创建与修改都要求完整时间段：`startAt`、`endAt` 同时存在且结束晚于开始，时间精度只能是 `approximate` 或 `exact`；缺少可靠依据时先核实，不编造时间，也不保存只有日期或单侧时刻的记录。`origin` 表示行为信息从哪里来，`verificationStatus` 表示确认状态，`timeAccuracy` 表示时间精度；三者互不替代。AI 推断创建时为 `unverified`，设备观测创建时默认为 `confirmed`，但仍保留观测证据与时间精度；非自动同步的设备数据有疑点时可显式设为 `unverified`，用户否定后可设为 `rejected`。证据必须非空，用于回溯判断依据。Agent 可根据对话中的隐性线索主动调用创建工具；小米运动健康全量与快速同步成功后，由 `health_tools/record-sync.ts` 批量写入睡眠和正式运动，不把步数采样写成行为记录。
