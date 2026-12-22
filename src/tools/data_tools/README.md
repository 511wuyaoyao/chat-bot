# data_tools

用户长期数据工具目录。这里的工具通过 `toolRegistry` 注册，供不同 Agent 按需选择。

- `create-*` / `update-*` / `delete-*`：维护用户知识目录、Markdown 文件和条目。
- `get-entry.ts`：统一搜索和精确读取入口；`query` 配合 `target=entry|file` 搜索，指定路径且不带 `query` 时分段读取 Markdown 原文件。
- `knowledge-index.ts`：查询前把当前用户的 Markdown 文件和逐行条目增量同步到该用户独立的 OpenSearch 索引，条目与文件分别存为 `entry`、`file` 文档。
- `knowledge-search.ts`：按当前用户索引搜索标题、路径和正文；文件全文的连续词组有额外加权。关键词命中优先，结果不足时用语义搜索补齐，模型不可用时仍返回关键词结果。
- `folder-tree.ts`：返回用户可见的数据目录树。
- `data_engine/`：封装底层文件读写和目录扫描逻辑。
- `input.ts` / `output.ts`：声明本目录的外部依赖与公开能力。

用户知识库固定存储在 `data/{userId}/data/`。工具参数中的 `folderPath` 始终相对于该知识库根目录，不包含前置的 `data/`。`session/`、`schedules.json`、`topic-queue.json` 等运行时数据仍位于 `data/{userId}/`，不在 data_tools 的扫描范围内。

OpenSearch 是可重建的搜索缓存，Markdown 文件仍是数据源。索引名含当前用户 ID，搜索工具不接受模型指定用户 ID；首次搜索创建当前用户索引，后续搜索只重建内容哈希变化的文档。搜索只返回少量命中的路径和摘要，精确读取不经过索引，长文件以 `offset` 续读。
