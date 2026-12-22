/**
 * delete_folder — 删除分类
 */

import { DELETE_FOLDER_DEFINITION } from "../../prompt/tools/data";

import { toolRegistry, ToolHandler } from "../../agent/tool-registry";
import { deleteFolder } from "./data_engine/output";

toolRegistry.register({
  definition: DELETE_FOLDER_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const folderPath = String(args.folderPath);
    const ok = deleteFolder(userId, folderPath);
    return ok
      ? { success: true, folderPath }
      : { success: false, error: `删除失败（可能不存在）：${folderPath}` };
  },
});
