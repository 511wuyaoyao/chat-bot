/**
 * delete_file — 删除文件
 */

import { DELETE_FILE_DEFINITION } from "../../prompt/tools/data";

import { toolRegistry } from "../../agent/tool-registry";
import { deleteFile } from "./data_engine/output";

toolRegistry.register({
  definition: DELETE_FILE_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const folderPath = String(args.folderPath);
    const fileName = String(args.fileName) + ".md";
    const ok = deleteFile(userId, folderPath, fileName);
    return ok
      ? { success: true, folderPath, fileName }
      : { success: false, error: `文件不存在：${folderPath}/${fileName}` };
  },
});
