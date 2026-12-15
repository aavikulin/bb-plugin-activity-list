// Shared fixtures and check tuple type for the plain-Node smoke release gate.
import type { ModelThread } from "../../src/model.ts";
import { MINUTE_MS } from "../../src/model.ts";
import type { DispatchOriginInput, OriginThread } from "../../src/origin.ts";

/** One named smoke assertion executed sequentially by scripts/smoke.ts. */
export type SmokeCheck = readonly [string, () => void | Promise<void>];

/** Fixed clock so ages and orders never depend on when the gate runs. */
export const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);

/** No live work: what bb reports for a thread with nothing running. */
export const IDLE_ACTIVITY: ModelThread["activity"] = {
  workflows: 0,
  backgroundAgents: 0,
  backgroundCommands: 0,
  planMode: 0,
};

/** Thread fixture satisfying both model grouping and origin resolution. */
export type FullThread = ModelThread & OriginThread;

/** Builds a visible idle user thread fixture aged relative to NOW. */
export function thread(
  id: string,
  projectId: string,
  minutesAgo: number,
  extra: Partial<FullThread> = {},
): FullThread {
  const at = NOW - minutesAgo * MINUTE_MS;
  return {
    id,
    projectId,
    parentThreadId: null,
    lifecycleOwnerThreadId: null,
    originPluginId: null,
    originKind: null,
    displayTitle: id,
    indicator: "none",
    activity: IDLE_ACTIVITY,
    isPinned: false,
    isHidden: false,
    isArchived: false,
    updatedAt: at,
    latestAttentionAt: 0,
    ...extra,
  };
}

/** Builds a pending user-initiated dispatch fixture for origin classification checks. */
export function dispatch(overrides: Partial<DispatchOriginInput> = {}): DispatchOriginInput {
  return {
    thread: {
      id: "thr_1",
      status: "pending",
      originPluginId: null,
      parentThreadId: null,
      lifecycleOwnerThreadId: null,
      originKind: null,
      queuedMessageCount: 0,
    },
    origin: "app",
    originPluginId: null,
    initiator: "user",
    senderThreadId: null,
    parentThreadId: null,
    queuedMessages: [],
    ...overrides,
  };
}
