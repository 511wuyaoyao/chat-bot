/**
 * update_entry — 更新条目
 */

import { UPDATE_ENTRY_DEFINITION, UPDATE_ENTRY_GUIDE } from "../../prompt/tools/data";

import { toolRegistry, ToolHandler } from "../../agent/tool-registry";
import { findEntryField, updateEntry } from "./data_engine/output";
import type { EntryData } from "./data_engine/output";

toolRegistry.register({
  usageGuide: UPDATE_ENTRY_GUIDE,
  definition: UPDATE_ENTRY_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const title = String(args.title);
    const fields = (args.fields as Record<string, unknown>) || {};

    const data: EntryData = { title };
    for (const [k, v] of Object.entries(fields)) {
      if (v === null || v === undefined) continue;
      data[k] = v;
    }

    // interestDelta：从现有条目读取原值再加减
    if (args.interestDelta) {
      const old = findEntryField(userId, title, "兴趣度");
      const oldVal = old ? parseInt(old) || 60 : 60;
      data["兴趣度"] = Math.max(0, Math.min(100, oldVal + (args.interestDelta as number)));
    }

    const opts = {
      ...(args.newFolder ? { newFolder: args.newFolder as string } : {}),
      ...(args.newFile ? { newFile: (args.newFile as string) + ".md" } : {}),
    };

    const located = updateEntry(userId, title, data, Object.keys(opts).length > 0 ? opts : undefined);
    return located
      ? { success: true, title, folderPath: located.folderPath, fileName: located.fileName }
      : { success: false, error: `找不到条目："${title}"` };
  },
});
