/**
 * record 目录向外暴露的数据结构、存储入口和 Agent 工具。
 */

export type { ActivityRecord, RecordCategory, RecordOrigin, RecordTimeAccuracy, RecordVerificationStatus } from "./types";
export {
  RecordStoreError,
  clearRecordStorageRootForTest,
  createRecord,
  deleteRecord,
  readRecords,
  setRecordStorageRootForTest,
  updateRecord,
  upsertDeviceRecords,
} from "./store";
export type { DeviceRecordInput } from "./store";
export { createRecordTool, deleteRecordTool, getRecordsTool, updateRecordTool } from "./tools";
