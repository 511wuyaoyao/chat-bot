/**
 * create_folder — 创建分类
 */

import { CREATE_FOLDER_DEFINITION } from "../../prompt/tools/data";

import { toolRegistry, ToolHandler } from "../../agent/tool-registry";
import { createFolder } from "./data_engine/output";

toolRegistry.register({
  definition: CREATE_FOLDER_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const folderPath = String(args.folderPath);
    const desc = args.description as string | undefined;
    const ok = createFolder(userId, folderPath, desc);
    return ok
      ? { success: true, folderPath }
      : { success: false, error: `创建失败（可能已存在）：${folderPath}` };
  },
});
