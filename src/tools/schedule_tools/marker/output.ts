/**
 * marker 目录允许向外暴露的公开边界。
 */

export type {
  Marker,
} from "./types";

export {
  MarkerStoreError,
  clearMarkerStoreForTest,
  createMarker,
  deleteMarker,
  readMarkers,
  setMarkerStorageRootForTest,
  updateMarker,
} from "./marker-store";
export type { MarkerStoreErrorCode } from "./marker-store";
export {
  listFiredMarkerOccurrences,
  recordMarkerFires,
} from "./marker-fire-store";
export type { MarkerFireRecord } from "./marker-fire-store";
export { collectMarkerProactiveFires } from "./proactive-fire";
export type { MarkerProactiveFire } from "./proactive-fire";
export { createMarkerTool } from "./create-marker";
export { deleteMarkerTool } from "./delete-marker";
export { getMarkersTool, registerTransactionSource } from "./get-markers";
export { updateMarkerTool } from "./update-marker";
