# memory_data_engine

长期记忆的 Markdown 存储引擎。每位用户对应 `data/{userId}/memory/memory.md`，固定按 `# 用户偏好`、`# 长期事实` 排列。提供文档初始化、分区读取、版本快照和带备份的文件替换；写入可校验读取时的版本。不负责提取、审核或决定记忆内容。

`input.ts` 登记外部依赖，`output.ts` 暴露公开能力。本目录不访问其他用户或其他数据目录。
