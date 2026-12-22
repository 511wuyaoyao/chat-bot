/**
 * attention 目录允许向外暴露的公开边界。
 */

export { buildAttention, shouldReplaceAttention, shouldReplaceDependentAttention } from "./index";
export type { AttentionRuntimeContext } from "./index";
export { groupChatAttentionText } from "./group_chat";
export { timeContext } from "./time";
export { clearTopicQueueCacheForTest, findByAskMessageId, flush, getAllTopics, pullActive, pushTopic, topicQueueText } from "./topic_queue";
export type { PersistDecision, TopicEntry } from "./topic_queue";
