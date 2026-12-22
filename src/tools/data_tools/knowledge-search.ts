/**
 * 本机 OpenSearch 知识检索：按用户索引和目标类型隔离，语义不可用时回退关键词查询。
 */
import { syncKnowledgeIndex } from "./knowledge-index";

export type KnowledgeTarget = "entry" | "file";

export interface KnowledgeSearchOptions {
  userId: string;
  query: string;
  target: KnowledgeTarget;
  folderPath?: string;
  fileName?: string;
  limit: number;
}

export interface KnowledgeMatch {
  title: string;
  sourcePath: string;
  fullPath: string;
  excerpt: string;
  score: number;
  entryOrdinal?: number;
}

const endpoint = process.env.OPENSEARCH_URL ?? "http://127.0.0.1:9200";

function pathFilter(folderPath?: string, fileName?: string): object[] {
  if (!folderPath && !fileName) return [];
  const folder = (folderPath ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (folder.split("/").includes("..") || fileName?.includes("/") || fileName?.includes("\\")) {
    throw new Error("搜索路径无效");
  }
  if (fileName) {
    const name = fileName.endsWith(".md") ? fileName : `${fileName}.md`;
    return [{ term: { sourcePath: folder ? `${folder}/${name}` : name } }];
  }
  return [{ prefix: { sourcePath: `${folder}/` } }];
}

function excerpt(value: string, query: string): string {
  const at = value.toLowerCase().indexOf(query.toLowerCase());
  const start = at < 0 ? 0 : Math.max(0, at - 50);
  return value.slice(start, start + 180).replace(/\s+/g, " ");
}

/** 查询已建立的当前用户索引；不接收来自模型的 userId。 */
export async function searchKnowledge(options: KnowledgeSearchOptions): Promise<{ matches: KnowledgeMatch[]; semanticUsed: boolean }> {
  const { userId, query, target, folderPath, fileName, limit } = options;
  if (!/^\d+$/.test(userId)) throw new Error("用户 ID 不适合索引名");
  await syncKnowledgeIndex(userId);
  const filters = [{ term: { userId } }, { term: { docType: target } }, ...pathFilter(folderPath, fileName)];
  const fields = target === "file"
    ? ["title^8", "fullPath^5", "fileContent^0.5"]
    : ["title^8", "fullPath^4", "body"];
  const lexical = { bool: { filter: filters, minimum_should_match: 1, should: [
    { term: { "title.raw": { value: query, boost: 30 } } },
    { term: { "title.normalized": { value: query, boost: 24 } } },
    { term: { "fullPath.raw": { value: query, boost: 12 } } },
    ...(target === "file" ? [{ match_phrase: { fileContent: { query, boost: 10.5 } } }] : []),
    { multi_match: { query, type: "best_fields", fields } },
  ] } };
  const index = `chatbot-knowledge-u${userId}-v1`;
  async function run(neuralModelId?: string): Promise<any> {
    const body = {
      size: limit,
      _source: ["title", "sourcePath", "fullPath", "body", "fileContent", "entryOrdinal"],
      query: neuralModelId ? { neural: { embedding: { query_text: query, model_id: neuralModelId,
        k: Math.max(40, limit), filter: { bool: { filter: filters } } } } } : lexical,
    };
    const response = await fetch(`${endpoint}/${index}/_search`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`OpenSearch ${response.status}: ${JSON.stringify(data).slice(0, 300)}`);
    return data;
  }

  function mapHits(data: any): KnowledgeMatch[] { return data.hits.hits.map((hit: any) => {
    const source = hit._source;
    const content = target === "file" ? source.fileContent ?? "" : source.body ?? "";
    return {
      title: source.title,
      sourcePath: source.sourcePath,
      fullPath: source.fullPath,
      excerpt: excerpt(content, query),
      score: Number(hit._score.toFixed(3)),
      ...(target === "entry" ? { entryOrdinal: source.entryOrdinal } : {}),
    };
  }); }
  const matches = mapHits(await run());
  let semanticUsed = false;
  if (matches.length < limit) {
    try {
      const response = await fetch(`${endpoint}/_ingest/pipeline/chatbot-knowledge-embedding-v1`, { signal: AbortSignal.timeout(3000) });
      if (response.ok) {
        const data = await response.json() as any;
        const modelId = data["chatbot-knowledge-embedding-v1"]?.processors?.[0]?.text_embedding?.model_id;
        if (modelId) {
          const semantic = mapHits(await run(modelId));
          semanticUsed = true;
          const seen = new Set(matches.map(item => `${item.sourcePath}\0${item.entryOrdinal ?? 0}`));
          for (const item of semantic) {
            const key = `${item.sourcePath}\0${item.entryOrdinal ?? 0}`;
            if (!seen.has(key)) { matches.push(item); seen.add(key); }
            if (matches.length >= limit) break;
          }
        }
      }
    } catch { /* 语义模型不可用时保留关键词结果。 */ }
  }
  return { matches, semanticUsed };
}
