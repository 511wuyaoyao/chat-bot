/**
 * add_entry — 创建条目
 */

import { ADD_ENTRY_DEFINITION, ADD_ENTRY_GUIDE } from "../../prompt/tools/data";

import { toolRegistry, ToolHandler } from "../../agent/tool-registry";
import { addEntry } from "./data_engine/output";
import type { EntryData } from "./data_engine/output";
import { nowLocal } from "../../utils/time-utils";

toolRegistry.register({
  usageGuide: ADD_ENTRY_GUIDE,
  definition: ADD_ENTRY_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const title = String(args.title);
    const folderPath = (args.folderPath as string) || "默认";
    const fileName = ((args.fileName as string) || "未分类") + ".md";
    const fields = (args.fields as Record<string, unknown>) || {};

    const data: EntryData = { title };
    for (const [k, v] of Object.entries(fields)) {
      if (v === null || v === undefined) continue;
      data[k] = v;
    }

    data.createdAt = nowLocal();

    const ok = addEntry(userId, folderPath, fileName, data);
    return ok
      ? { success: true, title, folderPath, fileName }
      : { success: false, error: `创建失败：${title}` };
  },
});
