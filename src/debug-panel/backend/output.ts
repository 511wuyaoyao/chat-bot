/**
 * debug-panel/backend 目录允许向外暴露的公开边界。
 */

export { startDebugServer } from "./server";
export { setHomeDeliveryCompletion } from "./schedule-browser";
export { addDebugTraceEvent, createDebugTrace, finishDebugTrace } from "./trace-store";
export {
  getDebugConfigState,
  patchDebugConfig,
  registerAccessReloadHook,
  registerHeartbeatReloadHook,
  registerPlatformReloadHook,
} from "./config-manager";
export type {
  DebugConfigField,
  DebugConfigGroup,
  DebugConfigPatchError,
  DebugConfigPatchResult,
  DebugConfigState,
} from "../contracts/output";
