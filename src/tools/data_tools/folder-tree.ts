/**
 * get_tree — 查看目录结构
 */

import { GET_TREE_DEFINITION } from "../../prompt/tools/data";

import { toolRegistry, ToolHandler } from "../../agent/tool-registry";
import { scanTree } from "./data_engine/output";

toolRegistry.register({
  definition: GET_TREE_DEFINITION,
  async execute(_args: Record<string, unknown>, userId: string) {
    const text = scanTree(userId);
    return { success: true, tree: text || "暂无数据" };
  },
});
