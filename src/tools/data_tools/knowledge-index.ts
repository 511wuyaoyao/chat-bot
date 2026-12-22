/**
 * 将当前用户的 Markdown 文件和条目增量同步到独立 OpenSearch 索引。
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const endpoint = process.env.OPENSEARCH_URL ?? "http://127.0.0.1:9200";

type Entry = {
  userId: string;
  docType: "entry" | "file";
  sourcePath: string;
  fileName: string;
  entryOrdinal: number;
  title: string;
  fullPath: string;
  pathSegments: string[];
  body: string;
  fileContent: string;
  semanticText: string;
  contentHash: string;
};

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const inFlight = new Map<string, Promise<{ total: number; changed: number; removed: number }>>();

/** 同一用户并发查询只执行一次同步，避免重复生成向量。 */
export function syncKnowledgeIndex(userId: string, apply = true): Promise<{ total: number; changed: number; removed: number }> {
  const active = inFlight.get(userId);
  if (active && apply) return active;
  const task = doSync(userId, apply);
  if (apply) {
    inFlight.set(userId, task);
    void task.finally(() => inFlight.delete(userId)).catch(() => undefined);
  }
  return task;
}

async function doSync(userId: string, apply: boolean): Promise<{ total: number; changed: number; removed: number }> {
if (!/^\d+$/.test(userId)) throw new Error("必须指定数字用户 ID");
const index = `chatbot-knowledge-u${userId}-v1`;
const root = path.resolve("data", userId, "data");
if (!fs.existsSync(root)) throw new Error(`知识库不存在：${root}`);
const documents = new Map<string, Entry>();

function walk(dir: string): void {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) { walk(file); continue; }
    if (!item.isFile() || !item.name.endsWith(".md") || item.name === "README.md") continue;
    const relative = path.relative(root, file).replace(/\\/g, "/");
    const segments = relative.replace(/\.md$/i, "").split("/");
    const fileContent = fs.readFileSync(file, "utf8");
    const fileTitle = segments.at(-1) ?? "";
    const fileSemanticText = `${fileTitle}。${segments.join("/")}。${fileTitle}。${fileContent}`.slice(0, 1800);
    const fileHash = digest(JSON.stringify({ relative, fileContent, fileSemanticText }));
    documents.set(digest(`${userId}\0${relative}\0file`), {
      userId, docType: "file", sourcePath: relative, fileName: item.name,
      entryOrdinal: 0, title: fileTitle, fullPath: segments.join("/"),
      pathSegments: segments, body: "", fileContent, semanticText: fileSemanticText,
      contentHash: fileHash,
    });
    let ordinal = 0;
    for (const line of fileContent.split(/\r?\n/)) {
      const match = line.match(/^-\s+(.+)/);
      if (!match) continue;
      ordinal++;
      const raw = match[1];
      const link = raw.match(/^\[(.+?)\]\(.+?\)/);
      const split = raw.search(/\s{2}|\t/);
      const title = (link?.[1] ?? (split > 0 ? raw.slice(0, split) : raw)).trim();
      if (!title) continue;
      const body = split > 0 ? raw.slice(split).trim() : "";
      const fullPath = [...segments, title].join("/");
      // 标题和完整路径重复出现，让本机向量模型优先捕获层级语义。
      const semanticText = `${title}。${fullPath}。${title}。${body}`.slice(0, 1800);
      const contentHash = digest(JSON.stringify({ title, fullPath, body, semanticText }));
      const id = digest(`${userId}\0${relative}\0${ordinal}`);
      documents.set(id, { userId, docType: "entry", sourcePath: relative, fileName: item.name,
        entryOrdinal: ordinal, title, fullPath, pathSegments: segments, body,
        fileContent: "", semanticText, contentHash });
    }
  }
}
walk(root);

async function request(uri: string, init?: RequestInit): Promise<any> {
  const response = await fetch(new URL(uri, endpoint), init);
  const raw = await response.text();
  if (!response.ok) throw new Error(`${response.status} ${uri}: ${raw.slice(0, 1000)}`);
  return raw ? JSON.parse(raw) : {};
}

const exists = await fetch(new URL(`/${index}`, endpoint), { method: "HEAD" });
if (exists.status === 404) {
  if (apply) {
    const template = fs.readFileSync(path.resolve("scripts/opensearch-knowledge-index.json"), "utf8");
    await request(`/${index}`, { method: "PUT", headers: { "content-type": "application/json" }, body: template });
  }
} else if (!exists.ok) throw new Error(`索引状态检查失败：${exists.status}`);
if (exists.ok && apply) {
  await request(`/${index}/_mapping`, {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ properties: {
      docType: { type: "keyword" }, fileName: { type: "keyword" },
      fileContent: { type: "text", analyzer: "cjk" },
    } }),
  });
}
const previous = new Map<string, string>();
if (exists.ok || apply) {
const existing = await request(`/${index}/_search`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ size: 10000, _source: ["contentHash"], query: { term: { userId } } }),
});
for (const hit of existing.hits.hits) previous.set(hit._id, hit._source.contentHash);
if (existing.hits.total.value > 10000) throw new Error("现有文档超过 10000 条，停止同步以避免误删");
}
const changed = [...documents].filter(([id, doc]) => previous.get(id) !== doc.contentHash);
const removed = [...previous.keys()].filter(id => !documents.has(id));
const summary = { total: documents.size, changed: changed.length, removed: removed.length };
if (!apply) return summary;

async function bulk(actions: string[], pipeline?: string): Promise<void> {
  const result = await request(`/_bulk${pipeline ? `?pipeline=${pipeline}` : ""}`, {
    method: "POST", headers: { "content-type": "application/x-ndjson" },
    body: `${actions.join("\n")}\n`,
  });
  if (result.errors) {
    const failures = result.items.filter((item: any) => (Object.values(item)[0] as any)?.error);
    throw new Error(`批量索引失败：${JSON.stringify(failures.slice(0, 2))}`);
  }
}

for (let i = 0; i < changed.length; i += 5) {
  const lines: string[] = [];
  for (const [id, doc] of changed.slice(i, i + 5)) {
    lines.push(JSON.stringify({ index: { _index: index, _id: id } }), JSON.stringify(doc));
  }
  await bulk(lines, "chatbot-knowledge-embedding-v1");
}
for (let i = 0; i < removed.length; i += 100) {
  await bulk(removed.slice(i, i + 100).map(id => JSON.stringify({ delete: { _index: index, _id: id } })));
}
if (changed.length || removed.length) await request(`/${index}/_refresh`, { method: "POST" });
return summary;
}
