# filter

语义 Reminder 评分前的纯资格过滤器。只保留已启用、宿主业务状态有效、当前实例尚未逾期的配置；Task 只接受 `pending`，Event 只接受 `confirmed`。若同时给出实例失效时刻和 Task DDL，取较早的边界。

本目录不计算模型曲线、不排序、不发送，也不读取存储。调用方从 Task/Event 与 Reminder 获得状态和实例失效时刻，再将过滤后的输入交给 `../score-reminder.ts`。
