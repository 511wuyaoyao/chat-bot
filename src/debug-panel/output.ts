/**
 * debug-panel 目录允许向外暴露的公开边界。
 */

export {
  addDebugTraceEvent,
  createDebugTrace,
  finishDebugTrace,
  getDebugConfigState,
  patchDebugConfig,
  registerAccessReloadHook,
  registerHeartbeatReloadHook,
  registerPlatformReloadHook,
  startDebugServer,
} from "./backend/output";
export type {
  DebugConfigField,
  DebugConfigGroup,
  DebugConfigPatchError,
  DebugConfigPatchResult,
  DebugConfigState,
} from "./backend/output";
