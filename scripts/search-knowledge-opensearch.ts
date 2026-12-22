/**
 * 调用与 Agent 相同的知识检索逻辑，便于独立验证用户隔离与两种搜索目标。
 * 用法：npx tsx scripts/search-knowledge-opensearch.ts --user 10001 --query "大卫.芬奇" [--target entry|file]
 */
import { searchKnowledge } from "../src/tools/data_tools/knowledge-search";

const args = process.argv.slice(2);
const option = (name: string) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : ""; };
const userId = option("--user");
const query = option("--query");
const target = option("--target") === "file" ? "file" : "entry";
if (!/^\d+$/.test(userId) || !query) throw new Error("需要 --user <数字 ID> --query <搜索词>");

searchKnowledge({ userId, query, target, limit: 5 }).then(result => {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}).catch(error => { process.stderr.write(`${error}\n`); process.exitCode = 1; });
