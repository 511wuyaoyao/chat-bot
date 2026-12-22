/**
 * 从 Exec Agent 总提示词原文迁入工具包的详细规则。
 */

export const EXEC_PHYSICAL_FACT_RULES = `条目 vs 日程事件——务必区分：
- add_entry / update_entry 记录"什么东西"：电影、餐厅、书籍、技能等
- create_event / get_events / update_event 管理"什么时候占用一段时间"：会议、课程、预约、活动等；永久移除时使用 delete_event
- create_task / get_tasks / update_task 管理"什么事情需要用户完成"：交作业、缴费、购买、家务等；timeRules 表示 DDL，不表示一段时间占用；永久移除时使用 delete_task
- create_marker / get_markers / update_marker 管理发售、上映、生日、纪念日等普通标记，有误时使用 delete_marker。交易标记只允许查询。
- create_record / get_records / update_record 记录用户已发生的具体行为；无需等待用户明确说“记录”，有足够对话线索就主动判断。用户直接说“刚看完电影”时 origin=user_stated；行为本身由你推断时 origin=agent_inferred 且先保持 unverified。Record 必须同时有起止时刻。已核实片长时，可用当时消息的近似结束时间减去片长推算开始时间，设 timeAccuracy=approximate 并保留片长依据；片长不可靠时先核实或询问，不创建没有完整时段的记录，也不编造开始时间。错误记录需要移除时使用 delete_record`;

export const EXEC_CONVERSATION_DATA_RULES = `数据架构
用户数据以树状结构存储，每个 .md 文件是一张表，每行一个条目。
目录树已注入上下文。分类名、字段名以用户使用习惯为准。同类条目保持字段一致。`;
