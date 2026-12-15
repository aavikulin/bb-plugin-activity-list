// Smoke checks for creator-origin classification, bounded KV budgets, and RPC schemas.
import assert from "node:assert/strict";
import {
  classifyDispatchOrigin,
  EMPTY_ORIGINS,
  hasImmutableLiveOrigin,
  MAX_STORED_ORIGINS,
  MAX_STORED_ORIGINS_BYTES,
  parseStoredOrigins,
  recordOrigin,
  resolveThreadOrigin,
  serializeOrigins,
  trackBoundedId,
} from "../../src/origin.ts";
import { listOriginsOutputSchema, nullInputSchema } from "../../src/origin-contract.ts";
import { dispatch, type SmokeCheck, thread } from "./fixtures.ts";

export const originChecks: readonly SmokeCheck[] = [
  [
    "dispatch origin classifies initial creation and keeps UI forks user",
    () => {
      // User opening or forking from the BB UI stays user.
      assert.equal(classifyDispatchOrigin(dispatch()), "user");
      assert.equal(
        classifyDispatchOrigin(
          dispatch({
            parentThreadId: "thr_parent",
            thread: {
              id: "thr_fork",
              status: "pending",
              originPluginId: null,
              parentThreadId: "thr_parent",
              lifecycleOwnerThreadId: null,
              originKind: "fork",
              queuedMessageCount: 0,
            },
          }),
        ),
        "user",
      );
      // Agent forking via CLI classifies as agent.
      assert.equal(
        classifyDispatchOrigin(
          dispatch({
            origin: "cli",
            parentThreadId: "thr_parent",
            thread: {
              id: "thr_cli_fork",
              status: "pending",
              originPluginId: null,
              parentThreadId: "thr_parent",
              lifecycleOwnerThreadId: null,
              originKind: "fork",
              queuedMessageCount: 0,
            },
          }),
        ),
        "agent",
      );
      // Standalone agent thread spawned via CLI or SDK without a parent.
      assert.equal(classifyDispatchOrigin(dispatch({ origin: "cli" })), "agent");
      assert.equal(classifyDispatchOrigin(dispatch({ origin: "sdk" })), "agent");
      // Automations plugin gets its own class; other plugins map to agent.
      assert.equal(
        classifyDispatchOrigin(dispatch({ origin: "plugin", originPluginId: "automations" })),
        "automation",
      );
      assert.equal(
        classifyDispatchOrigin(dispatch({ origin: "plugin", originPluginId: "super-agent" })),
        "agent",
      );
      // Non-fork child / lifecycle-owned threads classify as agent even with app origin.
      assert.equal(classifyDispatchOrigin(dispatch({ parentThreadId: "thr_parent" })), "agent");
    },
  ],
  [
    "dispatch origin ignores follow-ups, null origins, and skips immutable live origins from KV",
    () => {
      // Inline follow-up on a still-pending thread with queued creation messages is ignored.
      assert.equal(
        classifyDispatchOrigin(
          dispatch({
            origin: "plugin",
            originPluginId: "super-agent",
            thread: {
              id: "thr_queued_user",
              status: "pending",
              originPluginId: null,
              parentThreadId: null,
              lifecycleOwnerThreadId: null,
              originKind: null,
              queuedMessageCount: 1,
            },
          }),
        ),
        null,
      );
      // Core-driven sends/retries carry null origin and never classify as initial creation.
      assert.equal(classifyDispatchOrigin(dispatch({ origin: null, initiator: "agent" })), null);
      // Immutable live origin helper skips plugin/lifecycle-owned threads from KV writes.
      assert.equal(
        hasImmutableLiveOrigin({ originPluginId: "automations", lifecycleOwnerThreadId: null }),
        true,
      );
      assert.equal(
        hasImmutableLiveOrigin({ originPluginId: null, lifecycleOwnerThreadId: "thr_owner" }),
        true,
      );
      assert.equal(
        hasImmutableLiveOrigin({ originPluginId: null, lifecycleOwnerThreadId: null }),
        false,
      );
      // Grouped retry on a pending thread follows the first queued message.
      assert.equal(
        classifyDispatchOrigin(
          dispatch({
            origin: "mixed",
            initiator: "mixed",
            queuedMessages: [
              { origin: "app", originPluginId: null, initiator: "user", senderThreadId: null },
              {
                origin: "cli",
                originPluginId: null,
                initiator: "agent",
                senderThreadId: "thr_agent",
              },
            ],
          }),
        ),
        "user",
      );
      // Follow-up tell on an already-started user thread is ignored.
      assert.equal(
        classifyDispatchOrigin(
          dispatch({
            thread: {
              id: "thr_1",
              status: "idle",
              originPluginId: null,
              parentThreadId: null,
              lifecycleOwnerThreadId: null,
              originKind: null,
              queuedMessageCount: 0,
            },
            origin: "cli",
            initiator: "agent",
            senderThreadId: "thr_other",
          }),
        ),
        null,
      );
    },
  ],
  [
    "row origin prefers live bb fields, keeps UI forks user, and ignores prototype keys",
    () => {
      assert.equal(resolveThreadOrigin(thread("thr_u", "p", 1), EMPTY_ORIGINS), "user");
      assert.equal(
        resolveThreadOrigin(
          thread("thr_ui_fork", "p", 1, { parentThreadId: "thr_p", originKind: "fork" }),
          EMPTY_ORIGINS,
        ),
        "user",
      );
      assert.equal(
        resolveThreadOrigin(
          thread("thr_cli_fork", "p", 1, { parentThreadId: "thr_p", originKind: "fork" }),
          { thr_cli_fork: "agent" },
        ),
        "agent",
      );
      assert.equal(
        resolveThreadOrigin(
          thread("thr_auto", "p", 1, { originPluginId: "automations" }),
          EMPTY_ORIGINS,
        ),
        "automation",
      );
      assert.equal(
        resolveThreadOrigin(
          thread("thr_child", "p", 1, { parentThreadId: "thr_p" }),
          EMPTY_ORIGINS,
        ),
        "agent",
      );
      assert.equal(
        resolveThreadOrigin(
          thread("thr_owned", "p", 1, { lifecycleOwnerThreadId: "thr_p" }),
          EMPTY_ORIGINS,
        ),
        "agent",
      );
      assert.equal(
        resolveThreadOrigin(
          thread("thr_plugin", "p", 1, { originPluginId: "super-agent" }),
          EMPTY_ORIGINS,
        ),
        "agent",
      );
      assert.equal(
        resolveThreadOrigin(thread("thr_root_agent", "p", 1), { thr_root_agent: "agent" }),
        "agent",
      );
      // Prototype property names must never resolve as non-user origins.
      assert.equal(resolveThreadOrigin(thread("toString", "p", 1), EMPTY_ORIGINS), "user");
      assert.equal(resolveThreadOrigin(thread("constructor", "p", 1), EMPTY_ORIGINS), "user");
    },
  ],
  [
    "stored origins enforce entry and UTF-8 JSON byte budgets with FIFO eviction",
    () => {
      const corrupt = JSON.parse(
        '{"thr_a":"agent","thr_b":"automation","thr_bad":"user","":"agent","__proto__":"agent"}',
      );
      const parsed = parseStoredOrigins(corrupt);
      assert.deepEqual(serializeOrigins(parsed), { thr_a: "agent", thr_b: "automation" });
      assert.equal(parseStoredOrigins(["not", "an", "object"]).size, 0);

      const bounded = new Map<string, "agent" | "automation">();
      assert.equal(recordOrigin(bounded, "thr_1", "agent", 2), true);
      assert.equal(recordOrigin(bounded, "thr_1", "automation", 2), false);
      assert.equal(recordOrigin(bounded, "thr_2", "automation", 2), true);
      assert.equal(recordOrigin(bounded, "thr_3", "agent", 2), true);
      assert.deepEqual(serializeOrigins(bounded), { thr_2: "automation", thr_3: "agent" });

      // Byte budget caps oversized ids well under bb's 256 KiB KV limit.
      const byteCapped = new Map<string, "agent" | "automation">();
      const longA = `thr_${"a".repeat(200)}`;
      const longB = `thr_${"b".repeat(200)}`;
      const longC = `thr_é${"c".repeat(200)}`;
      const smallByteLimit = 460;
      assert.equal(recordOrigin(byteCapped, longA, "agent", 10, smallByteLimit), true);
      assert.equal(recordOrigin(byteCapped, longB, "agent", 10, smallByteLimit), true);
      assert.equal(recordOrigin(byteCapped, longC, "agent", 10, smallByteLimit), true);
      assert.ok(
        Buffer.byteLength(JSON.stringify(serializeOrigins(byteCapped)), "utf8") <= smallByteLimit,
      );
      assert.equal(byteCapped.has(longC), true);
      assert.equal(byteCapped.has(longA), false);

      const userIds = new Set<string>();
      trackBoundedId(userIds, "u1", 2);
      trackBoundedId(userIds, "u2", 2);
      trackBoundedId(userIds, "u3", 2);
      assert.deepEqual([...userIds], ["u2", "u3"]);
    },
  ],
  [
    "origin RPC schemas accept valid payloads and reject count- or byte-oversized ones",
    () => {
      assert.deepEqual(nullInputSchema["~standard"].validate(null), { value: null });
      assert.ok(nullInputSchema["~standard"].validate({}).issues);
      assert.deepEqual(
        listOriginsOutputSchema["~standard"].validate({
          origins: { thr_1: "agent", thr_2: "automation" },
        }),
        { value: { origins: { thr_1: "agent", thr_2: "automation" } } },
      );
      assert.ok(
        listOriginsOutputSchema["~standard"].validate({ origins: { thr_1: "user" } }).issues,
      );
      assert.ok(listOriginsOutputSchema["~standard"].validate({ origins: {}, extra: true }).issues);
      const countOversized: Record<string, "agent"> = {};
      for (let i = 0; i <= MAX_STORED_ORIGINS; i += 1) countOversized[`t_${i}`] = "agent";
      assert.ok(listOriginsOutputSchema["~standard"].validate({ origins: countOversized }).issues);
      const byteOversized: Record<string, "agent"> = {};
      for (let i = 0; i < 1_000; i += 1) {
        const key = `thr_${String(i).padStart(4, "0")}_${"x".repeat(240)}`;
        byteOversized[key] = "agent";
      }
      assert.ok(
        Buffer.byteLength(JSON.stringify(byteOversized), "utf8") > MAX_STORED_ORIGINS_BYTES,
      );
      assert.ok(listOriginsOutputSchema["~standard"].validate({ origins: byteOversized }).issues);
    },
  ],
];
