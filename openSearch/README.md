# 本机 OpenSearch 知识搜索

本目录存放 OpenSearch 3.9.0 Windows 安装包和运行实例。安装包、程序及运行数据不进入 Git；此 README 是本项目当前搜索方案的架构记录。Markdown 资料始终是数据源，OpenSearch 索引是可重建的搜索缓存。

## 部署与磁盘位置

- `opensearch-3.9.0/` 是本机安装目录。`auto-start-dev.bat` 在项目开发服务前启动或复用该实例；Windows 登录快捷方式 `QQ-Bot Dev Server.lnk` 调用这个脚本。
- 实例以单节点运行，`cluster.name=chat-bot-local`，只监听 `127.0.0.1:9200`，当前安全插件关闭。配置文件在 `opensearch-3.9.0/config/opensearch.yml`，JVM 堆在 `config/jvm.options` 配为 2 GB。实测 1 GB 堆加载本机语义模型后触发 ML 内存断路器。
- OpenSearch 自行管理 `opensearch-3.9.0/data/nodes/0/indices/{index UUID}/` 下的在线索引文件。每个用户的索引有独立 UUID 目录，但所有索引共用节点级 `path.data`、OpenSearch 进程和本机模型；不要手动移动 UUID 目录。用户原始资料位于 `data/{userId}/data/`。
- 索引名为 `chatbot-knowledge-u{userId}-v1`。当前每个用户一个索引，1 个主分片、0 个副本。`get_entry` 的执行端使用当前会话的 `userId` 选索引，不接受模型传入用户 ID；查询还同时过滤 `userId`。这属于应用层和索引层隔离，并非每用户独立的 OpenSearch 实例。

## 索引文档

索引器见 `src/tools/data_tools/knowledge-index.ts`，字段定义见 `scripts/opensearch-knowledge-index.json`。只扫描该用户 `data/` 下的 `.md` 文件，跳过 `README.md`；不会扫描同级的 `accounting/`、`session/`、`schedule/` 等运行时目录。

| `docType` | 一份索引文档对应 | 主要字段 |
|---|---|---|
| `file` | 一份 Markdown 文件 | 文件名去扩展名作为 `title`；分类路径和文件名构成 `fullPath`；整篇 Markdown 存入 `fileContent`。包括没有标准条目行的文件。 |
| `entry` | 一行 `- 标题  字段：内容` | 条目标题为 `title`；文件路径加条目标题为 `fullPath`；该行其余字段为 `body`；`sourcePath` 指回原文件。 |

两类文档都记录 `userId`、`sourcePath`、`pathSegments`、`contentHash`，并生成 `semanticText` 和 384 维 `embedding`。语义输入重复标题与完整路径以强调分类层级，再加入正文；最多取前 1800 字符。**文件的完整正文参与关键词搜索，但长文件后半部分目前不参与语义向量**。要做整篇语义检索，需在后续版本按段落建立多个向量块。

首次调用 `get_entry` 搜索时，为当前用户创建索引并同步文件；后续每次搜索先比对内容哈希，只更新变化的文档并删除源文件中已不存在的文档。同一用户并发搜索共用一次同步任务。也可手动预演或同步：

```powershell
npx tsx scripts/index-knowledge-opensearch.ts --user 10001
npx tsx scripts/index-knowledge-opensearch.ts --user 10001 --apply
```

索引写入使用 `chatbot-knowledge-embedding-v1` ingest pipeline，把 `semanticText` 转为 `embedding`。当前实例部署的是本机 ONNX 模型 `huggingface/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`，384 维；向量字段使用 Lucene HNSW 和余弦相似度。模型由整个 OpenSearch 实例共用，不按用户重复加载。`scripts/opensearch-knowledge-embedding.template.json` 用 `__MODEL_ID__` 占位，实际模型 ID 由本机 OpenSearch 注册后生成，不能把某次注册得到的 ID 当成跨安装环境的固定值。重装 OpenSearch 时需重新部署模型及 ingest pipeline，再重建索引。

## `get_entry` 查询与权重

`get_entry` 同时承担搜索和原文件精确读取，具体实现见 `src/tools/data_tools/get-entry.ts`、`knowledge-search.ts`：

- `{ query: "大卫.芬奇", target: "entry" }` 搜索条目；省略 `target` 时默认 `entry`。
- `{ query: "电影导演", target: "file" }` 搜索 Markdown 文件；可加 `folderPath`，或同时提供 `folderPath`/`fileName` 限定到具体文件。
- `{ folderPath: "娱乐/影视/电影", fileName: "电影" }` 不走索引，直接读取原文件；长文件用返回的 `nextOffset` 续读，以免工具结果被截断。

两种搜索均先执行关键词查询，结果少于 `limit`（默认 5、最多 8）时才调用本机语义模型补齐；语义查询失败时保留关键词结果。查询强制过滤当前用户 ID 和 `docType`，所以 `file` 与 `entry` 不混排。搜索结果只返回少量路径、摘要和分数，不把整篇文件注入模型上下文。

| 匹配条件 | `entry` | `file` |
|---|---:|---:|
| 原始标题完全匹配 `title.raw` | 30 | 30 |
| 归一化标题完全匹配 `title.normalized` | 24 | 24 |
| 完整路径完全匹配 `fullPath.raw` | 12 | 12 |
| 普通关键词：标题 `title` | 8 | 8 |
| 普通关键词：完整路径 `fullPath` | 4 | 5 |
| 普通关键词：条目正文 `body` / 文件全文 `fileContent` | 1 | 0.5 |
| 文件全文连续词组匹配 | 不使用 | 10.5 |

这些数字是 OpenSearch 查询的相对 boost，不是最终分数的固定占比；实际排序仍受 BM25、文档长度及其他命中条件影响。`title.normalized` 会删除空白、点号、间隔号、连字符和下划线，并做小写与拉丁重音折叠，因此“大卫芬奇”“大卫.芬奇”“大卫-芬奇”能命中同一标题。原始标题仍保留；路径和正文没有使用这套归一化键。文件全文的连续词组加分用于保留精确内容命中，普通内容匹配权重低于文件名和路径。

`scripts/opensearch-knowledge-hybrid.json` 保存了早期关键词/语义分数融合流水线配置，但**当前 `get_entry` 不调用它**；实际策略是关键词结果优先，数量不足再用语义结果补齐。修改该模板不会改变当前查询排序。

## 检索可达性评测（待建设）

这里所说的搜索测试是**具体资料能否被预期问法找到**的回归用例，不只是索引代码的单元测试。每个用例指定 `target=entry|file`、搜索词、期望命中的条目或文件，以及允许的最高名次 `topK`；评测应调用实际的 `get_entry` 搜索入口和 OpenSearch，统计 `Hit@1`、`Hit@5` 等结果。示例结构：

```json
{"target":"entry","query":"搏击俱乐部","expected":{"sourcePath":"娱乐/影视/电影/电影.md","title":"搏击俱乐部"},"topK":1}
{"target":"file","query":"电影导演","expected":{"sourcePath":"工作/参考/从业者/电影导演.md"},"topK":1}
```

对重要的 `entry` / `file` 持续积累多种问法：标题原文、标点和空格变体、分类路径、正文事实、别名及自然语言描述。既要覆盖精确查询，也要覆盖需要语义召回的查询。排名断言以 `topK` 和目标身份为准，不锁定 OpenSearch 的浮点分数。

**用例历史只增不减。**搜索失败时新增或修正实现，不删除失败用例来让评测通过。原资料删除、迁移或语义发生变化时，保留旧用例及失效原因，再追加对应新用例；评测只运行仍有效的用例。实现评测集时应把真实用户资料的用例保存在该用户的本地数据范围内，避免把私人内容提交到 Git。当前尚未实现这套自动化评测及用例文件，本节是后续开发约定。

## 运行边界

- 本机 OpenSearch 仅绑定回环地址；安全插件目前关闭，不能把 9200 端口直接暴露给其他机器。按用户选索引的限制由项目代码执行，不等同于 OpenSearch 自身的用户权限控制。
- OpenSearch 故障时，索引搜索会返回错误；不带 `query` 的 `get_entry` 精确读取仍直接使用 Markdown 原文件。
- 索引模板、模型流水线模板和手动同步脚本保存在项目顶层 `scripts/`。安装目录和索引数据都被 `.gitignore` 排除；只跟踪本 README。
