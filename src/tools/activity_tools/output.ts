/** activity_tools 目录公开的电脑活动记录入口。 */

export { WindowsActivityMonitor, resolveActivityUserId } from "./windows-monitor";
export { ActivityRecorder } from "./recorder";
export { classifyProcess } from "./app-classifier";
export { scheduleLifeRecordWriter } from "./liferecord-writer";
export type * from "./types";
