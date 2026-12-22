/**
 * 回填 topic 元数据（本地推导，不调用任何模型、不把消息送入 LLM 上下文）。
 *
 * 规则与 push_topic 的写时推导一致：一轮对话 = 一条 user 消息到下一个 user 消息之间的全部消息；
 * 该轮的 topic 取「user 消息上的 topic」，缺失时回退到本轮最后一条不带 tool_calls 的 assistant 消息；
 * 两者都没有则整轮跳过（不猜测话题）。区间内的 assistant 工具调用消息与 role=tool 结果消息一并标注。
 *
 * 用法：
 *   npx tsx scripts/backfill-topic-metadata.ts                  # 预演，只打印统计与样例
 *   npx tsx scripts/backfill-topic-metadata.ts --apply           # 实际写入（原子写）
 *   npx tsx scripts/backfill-topic-metadata.ts --user 10001  # 只处理指定用户
 *   npx tsx scripts/backfill-topic-metadata.ts --sample 5        # 打印更多样例轮次
 */

import fs from "fs";
import path from "path";

interface StoredMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  tool_calls?: unknown;
  tool_call_id?: string;
  topic?: string;
  deleted?: boolean;
  compactionLayer?: number | "checkpoint";
  [key: string]: unknown;
}

interface RoundPlan {
  topic: string;
  start: number;
  end: number;
  /** 需要新写入 topic 的消息下标。 */
  targets: number[];
  /** 本轮中被跳过的 checkpoint 消息数。 */
  skippedCheckpoint: number;
}

const DATA_ROOT = path.resolve(process.cwd(), "data");

function main(): void {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const userFilter = valueOf(args, "--user");
  const sampleCount = Number(valueOf(args, "--sample") ?? 3);

  const files = collectMainContextFiles(userFilter);
  if (files.length === 0) {
    console.log("未找到匹配的 main/context.json");
    return;
  }

  let totalTargets = 0;
  let totalRounds = 0;
  let totalUntopicedRounds = 0;
  let changedFiles = 0;
  const byRole = new Map<string, number>();
  const samples: string[] = [];

  for (const file of files) {
    const messages = readContext(file);
    if (!messages) continue;

    const plans = planRounds(messages);
    const targets = plans.flatMap((plan) => plan.targets);
    totalRounds += plans.length;
    totalUntopicedRounds += countUntopicedRounds(messages);
    if (targets.length === 0) continue;

    for (const plan of plans) {
      for (const index of plan.targets) {
        const key = roleLabel(messages[index]);
        byRole.set(key, (byRole.get(key) ?? 0) + 1);
      }
      if (samples.length < sampleCount) samples.push(sampleLine(file, messages, plan));
    }

    totalTargets += targets.length;
    changedFiles += 1;
    if (apply) {
      for (const plan of plans) {
        for (const index of plan.targets) messages[index].topic = plan.topic;
      }
      writeContext(file, messages);
    }
  }

  console.log(apply ? "== 回填结果 ==" : "== 预演结果（未写入）==");
  console.log(`扫描文件：${files.length}｜涉及改动文件：${changedFiles}`);
  console.log(`可推导轮次：${totalRounds}｜其中无 topic 轮次（跳过）：${totalUntopicedRounds}`);
  console.log(`待补 topic 的消息：${totalTargets}`);
  for (const [role, count] of [...byRole.entries()].sort()) {
    console.log(`  ${role}: ${count}`);
  }
  if (samples.length > 0) {
    console.log("-- 样例轮次 --");
    for (const line of samples) console.log(line);
  }
  if (!apply && totalTargets > 0) {
    console.log("加 --apply 实际写入。");
  }
}

/** 收集 main 子目录下的 context.json。 */
function collectMainContextFiles(userFilter?: string): string[] {
  const files: string[] = [];
  if (!fs.existsSync(DATA_ROOT)) return files;

  for (const user of fs.readdirSync(DATA_ROOT, { withFileTypes: true })) {
    if (!user.isDirectory()) continue;
    if (userFilter && user.name !== userFilter) continue;

    const sessionRoot = path.join(DATA_ROOT, user.name, "session");
    if (!fs.existsSync(sessionRoot)) continue;

    for (const session of fs.readdirSync(sessionRoot, { withFileTypes: true })) {
      if (!session.isDirectory()) continue;
      const file = path.join(sessionRoot, session.name, "main", "context.json");
      if (fs.existsSync(file)) files.push(file);
    }
  }
  return files.sort();
}

function readContext(file: string): StoredMessage[] | null {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf-8"));
    return Array.isArray(data) ? data as StoredMessage[] : null;
  } catch (err) {
    console.log(`跳过（解析失败）：${file} -> ${String(err)}`);
    return null;
  }
}

/** 原子写：先写 .tmp 再 rename，避免运行中的 bot 读到半截文件。 */
function writeContext(file: string, messages: StoredMessage[]): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(messages, null, 2), "utf-8");
  fs.renameSync(tmp, file);
}

/** 按轮切分并给出每轮需要补标的 topic。 */
function planRounds(messages: StoredMessage[]): RoundPlan[] {
  const plans: RoundPlan[] = [];

  for (let start = 0; start < messages.length; start++) {
    if (messages[start].role !== "user") continue;

    let end = start;
    while (end + 1 < messages.length && messages[end + 1].role !== "user") end++;

    const topic = resolveRoundTopic(messages, start, end);
    if (topic) {
      const targets: number[] = [];
      let skippedCheckpoint = 0;
      for (let i = start; i <= end; i++) {
        if (isCheckpoint(messages[i])) {
          skippedCheckpoint += 1;
          continue;
        }
        if (normalizeTopic(messages[i].topic) !== topic) targets.push(i);
      }
      plans.push({ topic, start, end, targets, skippedCheckpoint });
    }

    start = end;
  }

  return plans;
}

/** 轮次 topic：优先 user 消息，其次本轮最后一条非 tool_calls 的 assistant 消息。 */
function resolveRoundTopic(messages: StoredMessage[], start: number, end: number): string | undefined {
  const fromUser = normalizeTopic(messages[start].topic);
  if (fromUser) return fromUser;

  for (let i = end; i >= start; i--) {
    const msg = messages[i];
    if (msg.role !== "assistant" || hasToolCalls(msg)) continue;
    const topic = normalizeTopic(msg.topic);
    if (topic) return topic;
  }
  return undefined;
}

function countUntopicedRounds(messages: StoredMessage[]): number {
  let count = 0;
  for (let start = 0; start < messages.length; start++) {
    if (messages[start].role !== "user") continue;
    let end = start;
    while (end + 1 < messages.length && messages[end + 1].role !== "user") end++;
    if (!resolveRoundTopic(messages, start, end)) count += 1;
    start = end;
  }
  return count;
}

function hasToolCalls(msg: StoredMessage): boolean {
  return msg.role === "assistant" && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0;
}

function isCheckpoint(msg: StoredMessage): boolean {
  return msg.compactionLayer === "checkpoint";
}

function normalizeTopic(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const topic = value.trim();
  return topic || undefined;
}

function roleLabel(msg: StoredMessage): string {
  if (msg.role === "assistant" && hasToolCalls(msg)) return "assistant(tool_calls)";
  return msg.role;
}

function sampleLine(file: string, messages: StoredMessage[], plan: RoundPlan): string {
  const roles = [];
  for (let i = plan.start; i <= plan.end; i++) roles.push(roleLabel(messages[i]));
  const rel = path.relative(process.cwd(), file);
  return `  ${rel} [${plan.start}-${plan.end}] topic=「${plan.topic}」 角色序列=${roles.join(" → ")} 待补 ${plan.targets.length} 条`;
}

function valueOf(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index < 0) return undefined;
  return args[index + 1];
}

main();
