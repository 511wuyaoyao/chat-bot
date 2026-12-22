/**
 * 合成内部消息构造器。
 * 调度层在没有真实用户消息的情况下入队一条私聊：负数 message_id 与「系统」发送者让下游按内部消息处理，
 * 主 Agent 会像收到用户私聊一样处理并生成回复。
 */

import type { InternalMessage } from "../platform/output";

const DEFAULT_SENDER_NICKNAME = "系统轮询";
let systemMessageSeq = 0;

/** 构造一条内部私聊；senderNickname 用于区分是哪条调度路径触发的（轮询 / 扫描）。 */
export function buildSystemMessage(
  userId: string,
  prompt: string,
  senderNickname = DEFAULT_SENDER_NICKNAME
): InternalMessage {
  systemMessageSeq += 1;
  return {
    message_id: -Date.now() - systemMessageSeq,
    user_id: userId,
    person_id: userId,
    message_type: "private",
    raw_message: prompt,
    original_raw_message: prompt,
    category: "private_user_chat",
    sender: {
      nickname: senderNickname,
    },
    reply: null,
  };
}
