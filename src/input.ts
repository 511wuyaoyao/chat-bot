// 项目根层的外部输入登记点。
import type { startMiHealthSync } from "./tools/health_tools/output";
import type { buildSystemMessage } from "./scheduler/output";
import type { buildHealthPrompt } from "./prompt/trigger/output";
import type { getOrCreateSession, MessageQueue } from "./router/output";
import type { startCalendarDebounce, startDeliveryScanner, startProactive } from "./scheduler/output";
