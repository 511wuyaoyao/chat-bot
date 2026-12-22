/**
 * data_engine 目录允许向外暴露的公开边界。
 */

export type { EntryData, RecommendResult, TrackableEntry, TreeNode } from "./entities";
export { addEntry, createFolder, deleteEntry, deleteFile, deleteFolder, findEntryField, readFile, scanTree, updateEntry, updateFolder } from "./file-engine";
export { getKnowledgeRoot, getUserDataRoot, resolveKnowledgePath } from "./paths";
