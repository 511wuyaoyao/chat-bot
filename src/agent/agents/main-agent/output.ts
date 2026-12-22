/**
 * main-agent 目录允许向外暴露的公开边界。
 */

export { mainAgent } from "./index";
export type { AgentResult, AgentRunOptions, AgentRunInput } from "./index";
export { executeMainTool, getMainTools } from "./tools";
