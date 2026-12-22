/**
 * Record 的四个 Agent 增删改查工具及参数说明。
 */

import { CREATE_RECORD_DEFINITION, CREATE_RECORD_GUIDE, DELETE_RECORD_DEFINITION, GET_RECORDS_DEFINITION, UPDATE_RECORD_DEFINITION } from "../../../prompt/tools/schedule/record";

import type { ToolHandler } from "../../../agent/output";
import { RECORD_MESSAGES as M } from "../../../messages";
import { createRecord, deleteRecord, RecordStoreError, readRecords, updateRecord } from "./store";
import type { RecordCategory, RecordOrigin, RecordVerificationStatus } from "./types";

const originValues = ["user_requested", "user_stated", "agent_inferred", "device_observed"];
const statusValues = ["unverified", "confirmed", "rejected"];
const accuracyValues = ["approximate", "exact"];
const categoryValues = ["sleep", "exercise", "other"];

export const createRecordTool: ToolHandler = {
  usageGuide: CREATE_RECORD_GUIDE,
  definition: CREATE_RECORD_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      return { success: true, record: createRecord(userId, args) };
    } catch (error) {
      return toolError("创建", error);
    }
  },
};

export const getRecordsTool: ToolHandler = {
  definition: GET_RECORDS_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    if (!validQuery(args)) return { success: false, error: M.invalidQuery };
    try {
      const records = readRecords(userId).filter((record) =>
        (args.recordId === undefined || record.id === args.recordId) &&
        (args.fromDate === undefined || record.occurredOn >= (args.fromDate as string)) &&
        (args.toDate === undefined || record.occurredOn <= (args.toDate as string)) &&
        (args.origin === undefined || record.origin === args.origin) &&
        (args.category === undefined || record.category === args.category) &&
        (args.verificationStatus === undefined || record.verificationStatus === args.verificationStatus)
      );
      return { success: true, records };
    } catch (error) {
      return toolError("读取", error);
    }
  },
};

export const updateRecordTool: ToolHandler = {
  definition: UPDATE_RECORD_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      return { success: true, record: updateRecord(userId, args.recordId, args) };
    } catch (error) {
      return toolError("修改", error);
    }
  },
};

export const deleteRecordTool: ToolHandler = {
  definition: DELETE_RECORD_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      const record = deleteRecord(userId, args.recordId);
      return { success: true, recordId: record.id };
    } catch (error) {
      return toolError("删除", error);
    }
  },
};

function toolError(action: string, error: unknown): { success: false; error: string } {
  if (!(error instanceof RecordStoreError)) throw error;
  return { success: false, error: M.error(action, error.code, error.value) };
}

function validQuery(args: Record<string, unknown>): boolean {
  if (args.recordId !== undefined && (typeof args.recordId !== "string" || !args.recordId.trim())) return false;
  if (args.origin !== undefined && !originValues.includes(args.origin as RecordOrigin)) return false;
  if (args.category !== undefined && !categoryValues.includes(args.category as RecordCategory)) return false;
  if (args.verificationStatus !== undefined && !statusValues.includes(args.verificationStatus as RecordVerificationStatus)) return false;
  if ((args.fromDate === undefined) !== (args.toDate === undefined)) return false;
  if (args.fromDate === undefined) return true;
  return validDate(args.fromDate) && validDate(args.toDate) && (args.fromDate as string) <= (args.toDate as string);
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(0);
  date.setFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number(match[1]) > 0 && date.getFullYear() === Number(match[1]) && date.getMonth() === Number(match[2]) - 1 && date.getDate() === Number(match[3]);
}
