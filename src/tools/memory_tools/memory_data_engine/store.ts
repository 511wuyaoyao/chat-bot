/**
 * 按用户维护长期记忆 Markdown 文档的固定分区与带备份的替换写入。
 */

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface MemorySections {
  userPreferences: string;
  longTermFacts: string;
}

const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const EMPTY_DOCUMENT = "# 用户偏好\n\n# 长期事实\n";

function memoryPath(userId: string): string {
  if (!USER_ID_PATTERN.test(userId)) throw new Error("Invalid memory userId");
  return path.join(process.cwd(), "data", userId, "memory", "memory.md");
}

/** 首次访问时创建空白文档；已有文档保持原样。 */
export function ensureMemoryDocument(userId: string): string {
  const file = memoryPath(userId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, EMPTY_DOCUMENT, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return file;
}

/** 读取两个固定分区；不接受缺失或重复的一级标题，避免静默丢失内容。 */
function parseMemorySections(content: string): MemorySections {
  content = content.replace(/\r\n/g, "\n");
  const match = /^# 用户偏好\n([\s\S]*?)^# 长期事实\n([\s\S]*)$/m.exec(content);
  if (!match || match.index !== 0 || /^# /m.test(match[1]) || /^# /m.test(match[2])) {
    throw new Error("Invalid memory document sections");
  }
  return {
    userPreferences: match[1].trim(),
    longTermFacts: match[2].trim(),
  };
}

export function readMemorySections(userId: string): MemorySections {
  return parseMemorySections(fs.readFileSync(ensureMemoryDocument(userId), "utf8"));
}

/** 供读后写工具使用的文档版本号。 */
export function readMemorySnapshot(userId: string): MemorySections & { revision: string } {
  const content = fs.readFileSync(ensureMemoryDocument(userId), "utf8");
  return { ...parseMemorySections(content), revision: createHash("sha256").update(content).digest("hex") };
}

/** 一次写入完整的两个分区；临时文件与目标文件同目录。 */
export function writeMemorySections(userId: string, sections: MemorySections, expectedRevision?: string): void {
  if (typeof sections.userPreferences !== "string" || typeof sections.longTermFacts !== "string") {
    throw new Error("Invalid memory sections");
  }
  if (/^# /m.test(sections.userPreferences) || /^# /m.test(sections.longTermFacts)) {
    throw new Error("Memory sections cannot contain other top-level headings");
  }
  const file = ensureMemoryDocument(userId);
  if (expectedRevision !== undefined) {
    const current = fs.readFileSync(file, "utf8");
    if (createHash("sha256").update(current).digest("hex") !== expectedRevision) {
      throw new Error("Memory document changed since read");
    }
  }
  const content = `# 用户偏好\n\n${sections.userPreferences.trim()}\n\n# 长期事实\n\n${sections.longTermFacts.trim()}\n`;
  const temporary = `${file}.${randomUUID()}.tmp`;
  const backup = `${file}.${randomUUID()}.bak`;
  try {
    fs.writeFileSync(temporary, content, "utf8");
    fs.renameSync(file, backup);
    try {
      fs.renameSync(temporary, file);
    } catch (error) {
      fs.renameSync(backup, file);
      throw error;
    }
    fs.unlinkSync(backup);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}
