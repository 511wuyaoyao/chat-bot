/**
 * 调试面板配置接口的前后端共享类型。
 */

export type ConfigFieldType = "string" | "number" | "boolean" | "stringList" | "json" | "select" | "secretStatus";
export type ConfigFieldGroup = "platform" | "platformNapcat" | "platformQqbot" | "access" | "agent" | "model" | "debug" | "status";
export type ConfigFieldSection =
  | "modelCommon"
  | "modelMain"
  | "modelTopic"
  | "modelExec"
  | "agentTools"
  | "agentAttention"
  | "agentTopicAttention"
  | "agentTopicContext"
  | "agentEvents"
  | "agentCompaction";
export type ConfigDraftValue = string | number | boolean | string[];

export interface DebugConfigOption {
  label: string;
  value: string;
}

export interface DebugConfigField {
  key: string;
  label: string;
  group: ConfigFieldGroup;
  section?: ConfigFieldSection;
  type: ConfigFieldType;
  value: ConfigDraftValue | null;
  editable: boolean;
  sensitive: boolean;
  allowEmpty: boolean;
  description: string;
  min?: number;
  max?: number;
  configured?: boolean;
  options?: DebugConfigOption[];
}

export interface DebugConfigGroup {
  id: ConfigFieldGroup;
  key?: string;
  label: string;
}

export interface DebugConfigState {
  groups: DebugConfigGroup[];
  fields: DebugConfigField[];
  readOnlyStatus: Record<string, unknown>;
  validationErrors: string[];
  errors?: Record<string, string>;
}

export interface DebugConfigPatchResult extends DebugConfigState {
  success: boolean;
  updated: string[];
}

export interface DebugConfigPatchError {
  success: false;
  errors: Record<string, string>;
}
