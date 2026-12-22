/**
 * get_entry — 搜索知识条目或 Markdown 文件，并按路径分段读取原文件。
 */

import { GET_ENTRY_DEFINITION } from "../../prompt/tools/data";

import { toolRegistry } from "../../agent/tool-registry";
import { config } from "../../config/output";
import { KNOWLEDGE_SEARCH_MESSAGES } from "../../messages";
import { readFile } from "./data_engine/output";
import { searchKnowledge } from "./knowledge-search";

toolRegistry.register({
  definition: GET_ENTRY_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const query = typeof args.query === "string" ? args.query.trim().slice(0, 200) : "";
    const folderPath = typeof args.folderPath === "string" ? args.folderPath : "";
    const rawFileName = typeof args.fileName === "string" ? args.fileName : "";
    if (query) {
      const target = args.target === "file" ? "file" : "entry";
      const requestedLimit = Number(args.limit);
      const limit = Number.isInteger(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, 8) : 5;
      try {
        const result = await searchKnowledge({ userId, query, target, folderPath,
          fileName: rawFileName || undefined, limit });
        return { success: true, query, target, ...result };
      } catch (error) {
        return { success: false, query, target, error: String(error) };
      }
    }
    if (!rawFileName) return { success: false, error: KNOWLEDGE_SEARCH_MESSAGES.missingInput };
    const fileName = rawFileName.endsWith(".md") ? rawFileName : `${rawFileName}.md`;
    const content = readFile(userId, folderPath, fileName);
    if (!content) {
      return { success: false, error: KNOWLEDGE_SEARCH_MESSAGES.fileMissing(folderPath, fileName) };
    }
    const requestedOffset = Number(args.offset);
    const offset = Number.isInteger(requestedOffset) && requestedOffset > 0 ? requestedOffset : 0;
    let chunkLength = Math.min(3000, Math.max(1, config.agent.maxToolResultChars - 300));
    const result = () => {
      const chunk = content.slice(offset, offset + chunkLength);
      return { success: true, folderPath, fileName, content: chunk, offset,
        totalChars: content.length, nextOffset: offset + chunk.length < content.length ? offset + chunk.length : null };
    };
    while (chunkLength > 1 && JSON.stringify(result()).length > config.agent.maxToolResultChars) {
      chunkLength = Math.max(1, Math.floor(chunkLength * 0.75));
    }
    return result();
  },
});
