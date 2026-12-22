/**
 * data_tools 目录允许依赖和接收的上游边界。
 */

import type { toolRegistry, ToolHandler } from "../../agent/tool-registry";
import type { ADD_ENTRY_GUIDE, UPDATE_ENTRY_GUIDE } from "../../prompt/tools/output";
import type { nowLocal } from "../../utils/time-utils";
import type { addEntry, createFolder, deleteEntry, deleteFile, deleteFolder, findEntryField, readFile, scanTree, updateEntry, updateFolder } from "./data_engine/output";
