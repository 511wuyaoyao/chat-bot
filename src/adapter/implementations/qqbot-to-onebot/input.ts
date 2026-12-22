/**
 * qqbot-to-onebot 目录允许依赖和接收的上游边界。
 */

import type express from "express";
import type http from "http";
import type https from "https";
import type WebSocket from "ws";

import type {
  OneBot11AdapterOptions,
  OneBot11IncomingEvent,
  OneBot11Logger,
  OneBot11Runtime,
  OneBotDeleteMsgRequest,
  OneBotGetMsgData,
  OneBotGetMsgRequest,
  OneBotMessage,
  OneBotMessageSegment,
  OneBotSendGroupMsgRequest,
  OneBotSendMsgData,
  OneBotSendMsgRequest,
  OneBotSendPrivateMsgRequest,
} from "../../protocol/onebot11";
