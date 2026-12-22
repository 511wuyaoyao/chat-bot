/**
 * 预演或手动同步指定用户的知识索引，使用与 Agent 查询前同步相同的逻辑。
 * 用法：npx tsx scripts/index-knowledge-opensearch.ts --user 10001 [--apply]
 */
import { syncKnowledgeIndex } from "../src/tools/data_tools/knowledge-index";

const args = process.argv.slice(2);
const at = args.indexOf("--user");
const userId = at >= 0 ? args[at + 1] : "";
const apply = args.includes("--apply");
syncKnowledgeIndex(userId, apply).then(summary => {
  process.stdout.write(`${apply ? "已同步" : "预演"}用户 ${userId}：文档 ${summary.total}，新增或更新 ${summary.changed}，删除 ${summary.removed}\n`);
}).catch(error => { process.stderr.write(`${error}\n`); process.exitCode = 1; });
