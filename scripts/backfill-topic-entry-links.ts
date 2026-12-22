/**
 * 回填「话题 ↔ 知识库条目」双向关联（本地确定性重放，不调用任何模型、不把消息送入 LLM 上下文）。
 *
 * 数据来源：topic 会话上下文 data/{userId}/session/{mainSessionId}/topic/context.json。
 * 该上下文完整保留了每次 topic-agent 运行（被动分析 / /topic 主动对话）的工具调用顺序，
 * 本脚本按与运行时一致的规则重放：
 *   - 一次运行 = 一条 user 消息到下一个 user 消息之间的消息，运行开始时清空「本轮最近话题」；
 *   - push_topic → 记为本轮最近话题；
 *   - add_entry / update_entry / delete_entry 且工具结果 success=true 时，归属话题取
 *     「工具参数 topic（且该话题已在 topic-queue 中）」，否则「本轮最近话题」，
 *     与运行时 resolveEntryWriteTopic 的规则一致；没有归属话题一律跳过（不猜话题）。
 *   - 只回填此刻仍存在于知识库里的条目：已被删除、写入失败的条目自动排除。
 *
 * 回填产物（与运行时同一份数据）：
 *   - 话题侧：data/{userId}/topic-queue.json 中每个话题的 entries（多对多，引用条目当前位置）；
 *   - 条目侧：知识库条目行内追加「话题」字段（「、」分隔、去重、保持已有顺序）。
 *
 * 用法：
 *   npx tsx scripts/backfill-topic-entry-links.ts                  # 预演，只打印统计与样例
 *   npx tsx scripts/backfill-topic-entry-links.ts --apply          # 实际写入（原子写，可重复执行）
 *   npx tsx scripts/backfill-topic-entry-links.ts --user 10001
 *   npx tsx scripts/backfill-topic-entry-links.ts --sample 10
 */

import fs from "fs";
import path from "path";
import { getKnowledgeRoot, updateEntry } from "../src/tools/data_tools/data_engine/output";

const DATA_ROOT = path.resolve(process.cwd(), "data");
const TOPIC_FIELD = "话题";
const TOPIC_SEPARATOR = "、";
const WRITE_TOOLS = new Set(["add_entry", "update_entry"]);
const DELETE_TOOLS = new Set(["delete_entry"]);

interface StoredMessage {
  role?: string;
  content?: unknown;
  tool_calls?: unknown;
  tool_call_id?: unknown;
  [key: string]: unknown;
}

/** 一次条目写入调用，快照调用发生时「本轮最近话题」。 */
interface PendingCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  topicAtCall?: string;
}

/** 重放得到的「某话题写过 / 删过某标题」事件，按时间顺序。 */
interface LinkEvent {
  topic: string;
  title: string;
  kind: "write" | "delete";
  /** 归属来源：param=工具参数显式指定；run=回退到本轮最近一次 push_topic。 */
  source: "param" | "run";
}

interface EntryRef {
  folderPath: string;
  fileName: string;
  title: string;
}

/** 知识库里一条真实存在的条目。 */
interface EntryLocation extends EntryRef {
  filePath: string;
  line: string;
}

function main(): void {
  const argv = process.argv.slice(2);
  const apply = argv.includes("--apply");
  const userFilter = valueOf(argv, "--user");
  const sampleCount = Number(valueOf(argv, "--sample") ?? 5);

  const users = collectUsers(userFilter);
  if (users.length === 0) {
    console.log("未找到任何用户的 topic 会话上下文");
    return;
  }

  for (const user of users) processUser(user, apply, sampleCount);
  if (!apply) console.log("\n预演模式（未写入）。确认无误后加 --apply 实际写入。");
}

function processUser(user: string, apply: boolean, sampleCount: number): void {
  const files = collectTopicContextFiles(user);
  const queueFile = path.join(DATA_ROOT, user, "topic-queue.json");
  const queue = readJson(queueFile) as { topic?: unknown; entries?: unknown }[] | null;
  if (!Array.isArray(queue)) {
    console.log(`\n用户 ${user}：topic-queue.json 不存在或无法解析，跳过`);
    return;
  }
  const queueTopics = new Map<string, { topic?: unknown; entries?: unknown }>();
  for (const item of queue) queueTopics.set(String(item.topic ?? ""), item);

  const stats = {
    push: 0, writes: 0, deletes: 0, noTopic: 0, failed: 0, badArgs: 0,
    orphanResults: 0, ignoredResults: 0,
  };
  const events: LinkEvent[] = [];

  for (const file of files) {
    const messages = readJson(file);
    if (!Array.isArray(messages)) {
      console.log(`跳过（解析失败）：${path.relative(process.cwd(), file)}`);
      continue;
    }
    replayContext(messages as StoredMessage[], queueTopics, events, stats);
  }

  // 折叠事件：话题 → 写过的标题（首次出现顺序、去重）；删除事件只用于统计。
  const topicOrder: string[] = [];
  const titlesByTopic = new Map<string, { title: string; source: "param" | "run" }[]>();
  for (const ev of events) {
    if (ev.kind === "delete") continue;
    if (!titlesByTopic.has(ev.topic)) {
      titlesByTopic.set(ev.topic, []);
      topicOrder.push(ev.topic);
    }
    const list = titlesByTopic.get(ev.topic)!;
    const hit = list.find((item) => item.title === ev.title);
    if (!hit) list.push({ title: ev.title, source: ev.source });
    else if (ev.source === "param") hit.source = "param";
  }

  // 用知识库当前状态解析条目位置；找不到的跳过。
  const index = buildKnowledgeIndex(user);
  const resolved: { topic: string; ref: EntryRef; source: "param" | "run" }[] = [];
  const missing: { topic: string; title: string }[] = [];
  const corrections: { title: string; from: string; to: string }[] = [];
  const ambiguities: { title: string; topics: string[] }[] = [];
  let fuzzyMatched = 0;
  for (const topic of topicOrder) {
    for (const { title, source } of titlesByTopic.get(topic)!) {
      const location = index.exact.get(title) ?? index.all.find((item) => item.title.includes(title));
      if (!location) {
        missing.push({ topic, title });
        continue;
      }
      if (!index.exact.has(title)) fuzzyMatched += 1;
      const ref = refOf(location);

      // 回填修正：条目标题被另一个话题名完整包含、而当前归属话题名不含它时，
      // 大概率是同轮「画风一转」后写别的条目被错误继承（如 电路板头盔 → 异形普罗米修斯 话题）。
      // 唯一命中则改用包含标题的话题；多个命中视为歧义，保持原样并报告。
      let owner = topic;
      if (!topic.includes(title)) {
        const candidates = [...queueTopics.keys()].filter((name) => name !== topic && name.includes(title));
        if (candidates.length === 1) {
          owner = candidates[0];
          corrections.push({ title, from: topic, to: owner });
        } else if (candidates.length > 1) {
          ambiguities.push({ title, topics: candidates });
        }
      }
      resolved.push({ topic: owner, ref, source });
    }
  }

  // 话题不在 topic-queue 里的关联两侧都不建立（运行时 addTopicEntryRef 同样会拒绝，
  // 条目侧也不再写入悬空话题名，保证双向存储一致）。
  const linked = resolved.filter((item) => queueTopics.has(item.topic));

  // 条目侧：一个条目被哪些话题写到（保持话题首次出现顺序）。
  const byEntry = new Map<string, { ref: EntryRef; topics: string[] }>();
  for (const { topic, ref } of linked) {
    const key = entryKey(ref);
    if (!byEntry.has(key)) byEntry.set(key, { ref, topics: [] });
    const item = byEntry.get(key)!;
    if (!item.topics.includes(topic)) item.topics.push(topic);
  }

  // 话题侧：按话题合并 entries（归属修正可能引入没有写入事件的话题，取 linked 里的话题）。
  const linkedTopicOrder: string[] = [];
  for (const item of linked) {
    if (!linkedTopicOrder.includes(item.topic)) linkedTopicOrder.push(item.topic);
  }
  let refsAdded = 0;
  let refsExisting = 0;
  const topicsOutsideQueue = topicOrder.filter((topic) => !queueTopics.has(topic));
  for (const topic of linkedTopicOrder) {
    const item = queueTopics.get(topic);
    if (!item) continue;
    const existing = Array.isArray(item.entries) ? (item.entries as EntryRef[]) : [];
    const refs = linked.filter((r) => r.topic === topic).map((r) => r.ref);
    const merged = [...existing];
    for (const ref of refs) {
      if (merged.some((item2) => entryKey(item2) === entryKey(ref))) refsExisting += 1;
      else { merged.push(ref); refsAdded += 1; }
    }
  }

  // 条目侧：算出需要追加的「话题」值。
  const entryPlans: { ref: EntryRef; before: string; after: string }[] = [];
  for (const { ref, topics } of byEntry.values()) {
    const location = index.exact.get(ref.title)!;
    const before = parseFields(location.line)[TOPIC_FIELD] ?? "";
    const after = mergeTopicField(before, topics);
    if (after !== before) entryPlans.push({ ref, before, after });
  }

  console.log(`\n== 用户 ${user} ${apply ? "回填结果" : "预演结果（未写入）"} ==`);
  console.log(`topic 会话上下文：${files.length} 个文件`);
  console.log(
    `重放工具调用：push_topic ${stats.push} ｜ 条目写入 ${stats.writes + stats.deletes}` +
    `（无话题归属跳过 ${stats.noTopic} ｜ 执行失败 ${stats.failed} ｜ 参数解析失败 ${stats.badArgs}）`
  );
  console.log(
    `孤儿工具结果（找不到对应调用，疑似上下文被压缩）：${stats.orphanResults}；` +
    `其他工具结果：${stats.ignoredResults}`
  );
  console.log(`推导出关联的话题：${topicOrder.length} 个（不在 topic-queue 中跳过：${topicsOutsideQueue.length}）`);
  console.log(`可建立的关联：${linked.length} 条（话题不在队列中跳过：${resolved.length - linked.length} 条）`);
  console.log(`话题侧 entries：新增引用 ${refsAdded} 条，已存在 ${refsExisting} 条`);
  console.log(
    `条目侧「话题」字段：将写入 ${entryPlans.length} 个条目` +
    `（标题模糊匹配 ${fuzzyMatched} 个；知识库中找不到而跳过 ${missing.length} 个）`
  );
  if (topicsOutsideQueue.length > 0) {
    console.log(`-- 不在队列中的话题（不建立关联）--`);
    for (const topic of topicsOutsideQueue) console.log(`  「${topic}」`);
  }
  if (missing.length > 0) {
    console.log(`-- 知识库中已不存在（不建立关联）--`);
    for (const item of missing.slice(0, 10)) console.log(`  话题「${item.topic}」→ 条目「${item.title}」`);
    if (missing.length > 10) console.log(`  …其余 ${missing.length - 10} 条省略`);
  }
  if (corrections.length > 0) {
    console.log(`-- 归属修正（条目标题被别的话题名完整包含，改挂到那个话题）--`);
    for (const item of corrections) console.log(`  「${item.title}」：${item.from} → 「${item.to}」`);
  }
  if (ambiguities.length > 0) {
    console.log(`-- 归属歧义（多个话题名包含标题，保持原归属）--`);
    for (const item of ambiguities) console.log(`  「${item.title}」：候选 ${item.topics.map((t) => `「${t}」`).join("、")}`);
  }

  const samples = linked.slice(0, sampleCount);
  if (samples.length > 0) {
    console.log(`-- 关联明细（前 ${samples.length} / 共 ${linked.length} 条）--`);
    for (const { topic, ref, source } of samples) {
      const rel = `${ref.folderPath ? ref.folderPath + "/" : ""}${ref.fileName}`;
      console.log(`  「${topic}」(${source === "param" ? "指定" : "本轮推送"}) → ${rel} # ${ref.title}`);
    }
    const runCount = linked.filter((item) => item.source === "run").length;
    console.log(`  来源：参数指定 ${linked.length - runCount} 条，回退本轮推送 ${runCount} 条`);
  }

  const entrySamples = entryPlans.slice(0, sampleCount);
  if (entrySamples.length > 0) {
    console.log(`-- 条目侧写入明细（前 ${entrySamples.length} / 共 ${entryPlans.length} 条）--`);
    for (const plan of entrySamples) {
      const rel = `${plan.ref.folderPath ? plan.ref.folderPath + "/" : ""}${plan.ref.fileName}`;
      const before = plan.before ? `${plan.before} → ` : "";
      console.log(`  ${rel} # 「${plan.ref.title}」 ${before}${plan.after}`);
    }
  }

  if (!apply) return;

  // 话题侧写入：写入前重新读一次文件再合并，避免覆盖运行中的 bot 在这几秒里新加的话题。
  if (refsAdded > 0) {
    const fresh = readJson(queueFile) as { topic?: unknown; entries?: unknown }[] | null;
    if (!Array.isArray(fresh)) {
      console.log("topic-queue.json 重新读取失败，跳过话题侧写入");
    } else {
      for (const topic of linkedTopicOrder) {
        const item = fresh.find((entry) => String(entry.topic ?? "") === topic);
        if (!item) continue;
        const existing = Array.isArray(item.entries) ? (item.entries as EntryRef[]) : [];
        const merged = [...existing];
        for (const ref of linked.filter((r) => r.topic === topic).map((r) => r.ref)) {
          if (!merged.some((item2) => entryKey(item2) === entryKey(ref))) merged.push(ref);
        }
        item.entries = merged;
      }
      writeJsonAtomic(queueFile, fresh);
    }
  }

  // 条目侧写入（复用运行时同一个 updateEntry，保证格式一致）。
  let entryWritten = 0;
  let entryFailed = 0;
  for (const plan of entryPlans) {
    const located = updateEntry(user, plan.ref.title, {
      title: plan.ref.title,
      [TOPIC_FIELD]: plan.after,
    });
    if (located) entryWritten += 1;
    else {
      entryFailed += 1;
      console.log(`  写入失败（找不到条目）：「${plan.ref.title}」`);
    }
  }
  console.log(`已写入：topic-queue.json 更新 ${refsAdded > 0 ? "是" : "否（无新增）"}；条目「话题」字段 ${entryWritten} 个（失败 ${entryFailed} 个）`);
}

/** 重放一个 topic 会话上下文，把条目写入/删除事件按时间顺序追加进 events。 */
function replayContext(
  messages: StoredMessage[],
  queueTopics: Map<string, unknown>,
  events: LinkEvent[],
  stats: {
    push: number; writes: number; deletes: number; noTopic: number; failed: number;
    badArgs: number; orphanResults: number; ignoredResults: number;
  }
): void {
  let currentTopic: string | undefined;
  const pending = new Map<string, PendingCall>();
  /** 上下文里出现过的全部工具调用 id，用于区分「孤儿结果」与「不关注工具的结果」。 */
  const allCallIds = new Set<string>();

  for (const msg of messages) {
    if (msg.role === "user") {
      currentTopic = undefined;
      continue;
    }

    if (msg.role === "assistant" && Array.isArray(msg.tool_calls)) {
      for (const raw of msg.tool_calls as { id?: unknown; function?: { name?: unknown; arguments?: unknown } }[]) {
        const name = String(raw?.function?.name ?? "");
        const id = String(raw?.id ?? "");
        if (!name || !id) continue;
        allCallIds.add(id);
        const args = parseArgs(raw?.function?.arguments);
        if (args === null) {
          stats.badArgs += 1;
          continue;
        }
        if (name === "push_topic") {
          const topic = normalized(args.topic);
          if (topic) {
            currentTopic = topic;
            stats.push += 1;
          }
          continue;
        }
        if (WRITE_TOOLS.has(name) || DELETE_TOOLS.has(name)) {
          pending.set(id, { id, name, args, topicAtCall: currentTopic });
        }
      }
      continue;
    }

    if (msg.role !== "tool") continue;
    const call = pending.get(String(msg.tool_call_id ?? ""));
    if (!call) {
      if (allCallIds.has(String(msg.tool_call_id ?? ""))) stats.ignoredResults += 1;
      else stats.orphanResults += 1;
      continue;
    }
    pending.delete(call.id);

    const result = parseToolResult(msg.content);
    if (!result || result.success !== true) {
      stats.failed += 1;
      continue;
    }

    // 归属话题：模型显式指定且已在队列中优先，否则回退到本轮最近一次 push_topic。
    const specified = normalized(call.args.topic);
    const fromParam = Boolean(specified && queueTopics.has(specified));
    const topic = fromParam ? specified! : call.topicAtCall;
    if (!topic) {
      stats.noTopic += 1;
      continue;
    }

    const title = normalized(result.title) ?? normalized(call.args.title);
    if (!title) {
      stats.noTopic += 1;
      continue;
    }
    if (DELETE_TOOLS.has(call.name)) {
      stats.deletes += 1;
      events.push({ topic, title, kind: "delete", source: fromParam ? "param" : "run" });
    } else {
      stats.writes += 1;
      events.push({ topic, title, kind: "write", source: fromParam ? "param" : "run" });
    }
  }
}

// ====== 知识库读取（口径与 data_engine/file-engine 一致） ======

interface KnowledgeIndex {
  exact: Map<string, EntryLocation>;
  all: EntryLocation[];
}

/** 扫描知识库全部条目行，建立标题索引（先到先得，与引擎的精确匹配顺序一致）。 */
function buildKnowledgeIndex(user: string): KnowledgeIndex {
  const root = getKnowledgeRoot(user);
  const index: KnowledgeIndex = { exact: new Map(), all: [] };
  if (!fs.existsSync(root)) return index;

  (function walk(dir: string) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.name === "README.md") continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        walk(full);
        continue;
      }
      if (!item.name.endsWith(".md")) continue;
      const rel = path.relative(root, full).replace(/\\/g, "/");
      const sep = rel.lastIndexOf("/");
      const folderPath = sep < 0 ? "" : rel.slice(0, sep);
      const fileName = sep < 0 ? rel : rel.slice(sep + 1);
      for (const line of fs.readFileSync(full, "utf-8").split("\n")) {
        const title = parseTitle(line);
        if (!title) continue;
        const location: EntryLocation = { folderPath, fileName, title, filePath: full, line };
        index.all.push(location);
        if (!index.exact.has(title)) index.exact.set(title, location);
      }
    }
  })(root);

  return index;
}

/** 从条目行解析标题（镜像 file-engine.parseTitle）。 */
function parseTitle(line: string): string | null {
  const m = line.match(/^-\s+(.+)/);
  if (!m) return null;
  const content = m[1];
  const link = content.match(/^\[(.+?)\]\(.+?\)/);
  if (link) return link[1];
  const sep = content.search(/\s{2}|\t| {3}/);
  return sep > 0 ? content.slice(0, sep).trim() : content.trim();
}

/** 从条目行解析键值对字段（镜像 file-engine.parseEntry）。 */
function parseFields(line: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const m = line.match(/^-\s+(.+)/);
  if (!m) return fields;
  const sep = m[1].search(/\s{2}|\t| {3}/);
  if (sep < 0) return fields;
  for (const part of m[1].slice(sep).trim().split(/\s{2,}|\t+/)) {
    const idx = part.search(/[：:]/);
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key && value) fields[key] = value;
  }
  return fields;
}

/** 合并「话题」字段：去重、保持已有顺序、新话题追加在后（镜像 topic_entry_link.mergeTopicIntoField）。 */
function mergeTopicField(value: string, topics: string[]): string {
  const list = value.split(TOPIC_SEPARATOR).map((item) => item.trim()).filter(Boolean);
  for (const topic of topics) {
    const normalizedTopic = topic.trim();
    if (normalizedTopic && !list.includes(normalizedTopic)) list.push(normalizedTopic);
  }
  return list.join(TOPIC_SEPARATOR);
}

// ====== 工具 ======

function collectUsers(userFilter?: string): string[] {
  if (!fs.existsSync(DATA_ROOT)) return [];
  const users: string[] = [];
  for (const item of fs.readdirSync(DATA_ROOT, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    if (userFilter && item.name !== userFilter) continue;
    if (collectTopicContextFiles(item.name).length > 0) users.push(item.name);
  }
  return users.sort();
}

function collectTopicContextFiles(user: string): string[] {
  const sessionRoot = path.join(DATA_ROOT, user, "session");
  if (!fs.existsSync(sessionRoot)) return [];
  const files: string[] = [];
  for (const session of fs.readdirSync(sessionRoot, { withFileTypes: true })) {
    if (!session.isDirectory()) continue;
    const file = path.join(sessionRoot, session.name, "topic", "context.json");
    if (fs.existsSync(file)) files.push(file);
  }
  return files.sort();
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

/** 原子写（先写 .tmp 再 rename），避免运行中的 bot 读到半截文件。 */
function writeJsonAtomic(file: string, data: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmp, file);
}

function parseArgs(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string") return null;
  try {
    const data = JSON.parse(raw);
    return data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function parseToolResult(content: unknown): Record<string, unknown> | null {
  if (typeof content !== "string") return null;
  try {
    const data = JSON.parse(content);
    return data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function normalized(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text || undefined;
}

function refOf(location: EntryRef): EntryRef {
  return { folderPath: location.folderPath, fileName: location.fileName, title: location.title };
}

function entryKey(ref: EntryRef): string {
  return `${ref.folderPath}/${ref.fileName}#${ref.title}`;
}

function valueOf(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index < 0) return undefined;
  return args[index + 1];
}

main();
