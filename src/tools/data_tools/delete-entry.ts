/**
 * delete_entry — 删除条目
 */

import { DELETE_ENTRY_DEFINITION } from "../../prompt/tools/data";

import { toolRegistry, ToolHandler } from "../../agent/tool-registry";
import { deleteEntry } from "./data_engine/output";

toolRegistry.register({
  definition: DELETE_ENTRY_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const title = String(args.title);
    const ok = deleteEntry(userId, title);
    return ok
      ? { success: true, title }
      : { success: false, error: `找不到条目："${title}"` };
  },
});
