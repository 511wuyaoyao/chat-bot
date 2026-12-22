/**
 * 将模型可见的工具定义格式化为系统提示词内容。
 */

import type { ToolDefinition } from "../../agent/tool-registry";

export function formatToolDefinitions(tools: ToolDefinition[]): string {
  if (tools.length === 0) return "- 当前没有注入工具定义。";

  return tools.map((tool) => {
    const fn = tool.function;
    const required = new Set(fn.parameters.required || []);
    const params = Object.entries(fn.parameters.properties || {})
      .map(([name, schema]) => {
        const desc = paramDescription(schema);
        const mark = required.has(name) ? "必填" : "可选";
        return `  - ${name}（${mark}）：${desc}`;
      });

    return [
      `- ${fn.name}：${fn.description}`,
      params.length > 0 ? params.join("\n") : "  - 无参数",
    ].join("\n");
  }).join("\n");
}

function paramDescription(schema: unknown): string {
  if (!schema || typeof schema !== "object") return "无描述";
  const obj = schema as { description?: unknown; enum?: unknown; type?: unknown };
  const parts: string[] = [];
  if (typeof obj.description === "string" && obj.description.trim()) {
    parts.push(obj.description.trim());
  }
  if (Array.isArray(obj.enum) && obj.enum.length > 0) {
    parts.push(`可选值：${obj.enum.map(String).join(" / ")}`);
  }
  if (parts.length === 0 && typeof obj.type === "string") {
    parts.push(`类型：${obj.type}`);
  }
  return parts.join("；") || "无描述";
}
