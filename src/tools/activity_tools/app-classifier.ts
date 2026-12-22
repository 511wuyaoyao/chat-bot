/** 根据进程身份和路径生成电脑活动记录分类，不调用模型。 */

import { isBuiltinIgnored } from "./ignore-rules";
import type { AppIdentity, ProcessSnapshot } from "./types";

const CREATIVE: Record<string, string> = {
  "blender.exe": "Blender", "afterfx.exe": "After Effects", "photoshop.exe": "Photoshop", "code.exe": "VS Code",
  "grimorio.exe": "Grimorio 参考库",
};
const GAME_NAMES = [
  "eldenring", "cs2", "counter-strike", "valorant", "genshin", "starrail", "leagueoflegends", "league of legends",
  "dota2", "fortnite", "minecraft", "apex", "overwatch", "pubg", "warframe", "cyberpunk", "monsterhunter",
  "call of duty", "cod25", "death stranding", "left 4 dead", "marathon", "marvelrivals", "marvel rivals",
  "nierautomata", "nier:automata", "slaythespire2", "slay the spire 2", "granblue fantasy versus",
  "gbvsr", "zenlesszonezero", "zenless zone zero", "codm",
];
const GAME_PATHS = ["steamapps\\common", "epic games", "riot games", "battle.net", "\u6e38\u620f", "games\\", "star rail game", "zenlesszonezero game", "codm"];

export function classifyProcess(snapshot: ProcessSnapshot): AppIdentity | undefined {
  const executable = snapshot.executable.toLowerCase();
  if (!executable || isBuiltinIgnored(executable, snapshot.path)) return undefined;
  if (executable === "cod.exe" || executable === "cod25-cod.exe") {
    const name = executable === "cod25-cod.exe" ? "Call of Duty®: Black Ops 7" : "Call of Duty®";
    return { ...identity(snapshot, name, "gaming", 0.9), fingerprint: "game:call-of-duty",
      namePriority: executable === "cod25-cod.exe" ? 1 : 0 };
  }
  const creativeName = CREATIVE[executable];
  if (creativeName) return identity(snapshot, creativeName, "creative_work", 0.98);
  const haystack = `${executable} ${(snapshot.path ?? "").toLowerCase()} ${(snapshot.windowTitle ?? "").toLowerCase()}`;
  if (GAME_NAMES.some((name) => haystack.includes(name)) || GAME_PATHS.some((name) => haystack.includes(name))) {
    return identity(snapshot, snapshot.windowTitle?.trim() || snapshot.executable.replace(/\.exe$/i, ""), "gaming", 0.9);
  }
  return undefined;
}

function identity(snapshot: ProcessSnapshot, displayName: string, category: "gaming" | "creative_work", confidence: number): AppIdentity {
  const executable = snapshot.executable.toLowerCase();
  return { fingerprint: `${snapshot.path ?? executable}:${executable}`, executable: snapshot.executable, displayName, handling: "recordable", category, confidence, source: "rule" };
}
