// Smoke checks for untrusted localStorage preference parsing and fallbacks.
import assert from "node:assert/strict";
import { DEFAULT_PREFS, parsePrefs } from "../../src/prefs-parse.ts";
import { setProjectParent } from "../../src/project-tree.ts";
import type { SmokeCheck } from "./fixtures.ts";

export const prefsChecks: readonly SmokeCheck[] = [
  [
    "project nesting rejects cycles and can be removed",
    () => {
      const parents = setProjectParent(setProjectParent([], "b", "a"), "c", "b");
      assert.deepEqual(setProjectParent(parents, "a", "c"), parents);
      assert.deepEqual(setProjectParent(parents, "b", null), [["c", "b"]]);
      assert.deepEqual(
        parsePrefs(
          JSON.stringify({
            projectParents: [
              ["b", "a"],
              ["a", "b"],
              [1, "a"],
            ],
          }),
        ).projectParents,
        [["b", "a"]],
      );
    },
  ],
  [
    "stored prefs are validated and fall back on bad data",
    () => {
      assert.deepEqual(parsePrefs(null), DEFAULT_PREFS);
      assert.deepEqual(parsePrefs("not json"), DEFAULT_PREFS);
      assert.deepEqual(parsePrefs("[]"), DEFAULT_PREFS);
      assert.deepEqual(
        parsePrefs(JSON.stringify({ collapsedGroups: ["a", 3, ""], filter: "rm -rf" })),
        {
          projectParents: [],
          projectOrder: [],
          threadOrder: [],
          collapsedGroups: ["a"],
          collapsedThreads: [],
          filter: "all",
          showAgentThreads: false,
        },
      );
      assert.equal(parsePrefs(JSON.stringify({ filter: "needs-input" })).filter, "needs-input");
      assert.equal(parsePrefs(JSON.stringify({ showAgentThreads: true })).showAgentThreads, true);
      assert.equal(parsePrefs(JSON.stringify({ showAgentThreads: false })).showAgentThreads, false);
      // Only an explicit boolean true enables agent rows; coerced, null, or polluted shapes stay hidden.
      assert.equal(
        parsePrefs(JSON.stringify({ showAgentThreads: "true" })).showAgentThreads,
        false,
      );
      assert.equal(parsePrefs(JSON.stringify({ showAgentThreads: 1 })).showAgentThreads, false);
      assert.equal(parsePrefs(JSON.stringify({ showAgentThreads: null })).showAgentThreads, false);
      assert.equal(parsePrefs('{"__proto__":{"showAgentThreads":true}}').showAgentThreads, false);
      // Calm states have no chip, so a stored filter on them would hide most
      // threads with nothing on screen to clear it.
      assert.equal(parsePrefs(JSON.stringify({ filter: "idle" })).filter, "all");
      assert.equal(parsePrefs(JSON.stringify({ filter: "draft" })).filter, "all");
      assert.equal(
        parsePrefs(JSON.stringify({ collapsedThreads: ["x".repeat(300)] })).collapsedThreads.length,
        0,
      );
    },
  ],
];
