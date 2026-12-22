/**
 * debug-panel/frontend/views/status 目录允许依赖和接收的上游边界。
 */

import type { debugApi } from "../../api";
import type { JsonBlock, Meta } from "../../components/output";
import type { DebugStatus } from "../../types";
import type { formatBytes } from "../../utils/output";
import type { useCallback, useEffect, useState } from "react";
