/**
 * context-manager 目录允许向外暴露的公开边界。
 */

export {
  clearCheckpointCompactionForTest,
  clearContextCompactionCooldownForTest,
  maybeCompactContext,
  scheduleCheckpointCompaction,
  setCheckpointModelRunnerForTest,
} from "./index";
export type {
  CheckpointCompactionInput,
  CheckpointCompactionScheduleResult,
  CheckpointModelRequest,
  CheckpointModelRunner,
} from "./index";
export type {
  ContextCompactionActor,
  ContextCompactionLayer,
} from "./index";
export type { MainContextCompactionLayer } from "./main-agent";
export type { TopicContextCompactionLayer } from "./topic-agent";
