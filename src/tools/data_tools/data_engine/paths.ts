/**
 * 用户知识库存储路径策略，集中管理物理根目录与越界校验。
 */

import path from "path";

const DATA_ROOT = path.resolve(process.cwd(), "data");
const KNOWLEDGE_DIRECTORY_NAME = "data";
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** 返回用户运行时数据与知识库的共同根目录。 */
export function getUserDataRoot(userId: string): string {
  if (!USER_ID_PATTERN.test(userId)) {
    throw new Error(`Invalid data userId: ${userId}`);
  }
  return path.resolve(DATA_ROOT, userId);
}

/** 返回 data_tools 专用的用户知识库根目录。 */
export function getKnowledgeRoot(userId: string): string {
  return path.join(getUserDataRoot(userId), KNOWLEDGE_DIRECTORY_NAME);
}

/** 在知识库根目录内解析路径，并拒绝任何目录穿越。 */
export function resolveKnowledgePath(userId: string, ...segments: string[]): string {
  const root = getKnowledgeRoot(userId);
  const target = path.resolve(root, ...segments);
  const relative = path.relative(root, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Knowledge path escaped root: ${segments.join("/")}`);
  }
  return target;
}
