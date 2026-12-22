/** 提供电脑活动记录器的内置常驻软件忽略规则。 */

const IGNORED_EXECUTABLES = new Set([
  "msedge.exe", "chrome.exe", "firefox.exe", "qq.exe", "wechat.exe", "telegram.exe",
  "explorer.exe", "lively.exe", "webview2.exe", "onedrive.exe", "inputhost.exe",
  "searchhost.exe", "shellexperiencehost.exe", "textinputhost.exe", "steam.exe", "epicgameslauncher.exe",
  "riotclientservices.exe", "battle.net.exe", "blizzardupdateagent.exe",
]);

const IGNORED_KEYWORDS = ["vpn", "proxy", "clash", "v2ray", "sing-box", "梯子", "代理"];

export function isBuiltinIgnored(executable: string, path?: string): boolean {
  const name = executable.trim().toLowerCase();
  if (IGNORED_EXECUTABLES.has(name)) return true;
  const haystack = `${name} ${(path ?? "").toLowerCase()}`;
  return IGNORED_KEYWORDS.some((keyword) => haystack.includes(keyword));
}
