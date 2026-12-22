# scripts

一次性运维/回填脚本目录。脚本直接操作 `data/` 下的真实数据，运行前先看脚本头部注释的用法说明；默认一律是**预演（dry-run）**，确认后再加 `--apply`。

## 脚本

- `index-knowledge-opensearch.ts`：预演或手动增量同步指定用户的 Markdown 文件与条目到其独立 OpenSearch 索引；首次通过 `get_entry` 搜索时也会自动执行同一同步逻辑。
  - 用法：`npx tsx scripts/index-knowledge-opensearch.ts --user 10001 [--apply]`
- `search-knowledge-opensearch.ts`：使用与 Agent 相同的搜索实现验证 `entry` / `file` 命中。
  - 用法：`npx tsx scripts/search-knowledge-opensearch.ts --user 10001 --query "电影" --target file`
- `opensearch-knowledge-index.json` / `opensearch-knowledge-embedding.template.json`：索引字段与语义向量处理器配置。`opensearch-knowledge-hybrid.json` 是已创建的融合流水线配置；当前工具采用关键词结果优先、语义补足的查询顺序，不调用该流水线。

- `backfill-topic-metadata.ts`：按轮次回填 main 会话上下文的 `topic` 元数据。
  - 纯本地推导，**不调用任何模型、不把消息列表送入 LLM 上下文**：一轮对话 = 一条 user 消息到下一个 user 消息之间的全部消息；轮次 topic 取 user 消息上的 topic，缺失时回退到本轮最后一条不带 `tool_calls` 的 assistant 消息；两者都没有的轮次整轮跳过（不猜测话题）。
  - 区间内的 `assistant(tool_calls)` 消息与 `role=tool` 结果消息会被标注成与气泡相同的 topic，和 `push_topic` 的写时推导规则一致；`compactionLayer=checkpoint` 的摘要消息不参与。
  - 写入是原子写（`.tmp` + rename），可重复执行（幂等）。
  - 用法：`npx tsx scripts/backfill-topic-metadata.ts [--apply] [--user <id>] [--sample N]`

- `backfill-topic-entry-links.ts`：按运行时同一套规则回填「话题 ↔ 知识库条目」双向关联。
  - 数据来源是 topic 会话上下文 `data/{userId}/session/{mainSessionId}/topic/context.json` 里的工具调用顺序，纯本地确定性重放，**不调用模型**：一次运行 = 一条 user 消息到下一个 user 消息之间；`push_topic` 记为本轮最近话题；条目写入的归属话题取「工具参数 topic（且该话题已在 topic-queue 中）」否则「本轮最近话题」，与 `resolveEntryWriteTopic` 一致；没有归属话题的写入不建立关联。
  - 产物与运行时同一份数据：话题侧写 `topic-queue.json` 的 `entries`，条目侧在知识库条目行追加「话题」字段（`、` 分隔）。两侧都只处理 topic-queue 里存在的话题；知识库里已不存在的条目自动跳过。
  - 回填修正：条目标题被另一个话题名完整包含、而当前归属话题名不含它时（同轮「画风一转」后被错误继承），唯一命中则改挂到包含它的话题，多个命中按歧义保留原样并打印。
  - 写入前建议先跑预演核对关联明细；话题侧写入是「重新读一遍文件再合并」的原子写，可重复执行（幂等）。
  - 用法：`npx tsx scripts/backfill-topic-entry-links.ts [--apply] [--user <id>] [--sample N]`
