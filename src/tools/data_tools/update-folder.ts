/**
 * update_folder — 更新分类（改名 / 改描述）
 */

import { UPDATE_FOLDER_DEFINITION } from "../../prompt/tools/data";

import { toolRegistry, ToolHandler } from "../../agent/tool-registry";
import { updateFolder } from "./data_engine/output";

toolRegistry.register({
  definition: UPDATE_FOLDER_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const folderPath = String(args.folderPath);
    const changes: { name?: string; description?: string } = {};
    if (args.newName) changes.name = args.newName as string;
    if (args.description !== undefined) changes.description = args.description as string;
    if (!changes.name && changes.description === undefined) {
      return { success: false, error: "请指定 newName 或 description" };
    }
    const ok = updateFolder(userId, folderPath, changes);
    return ok
      ? { success: true, folderPath }
      : { success: false, error: `更新失败：${folderPath}` };
  },
});
