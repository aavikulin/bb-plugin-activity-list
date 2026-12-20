// Smoke checks for the pure list model: sorting, trees, statuses, roll-ups,
// group view rules, row prominence, and agent visibility filtering.
import assert from "node:assert/strict";
import { canDrop } from "../../src/drop-target.ts";
import {
  ancestorIds,
  buildGroups,
  compareThreadOrder,
  DAY_MS,
  formatAge,
  groupView,
  HOUR_MS,
  hasUnclassifiedVisibleThread,
  isUrgentStatus,
  MINUTE_MS,
  projectName,
  ROLLUP_KINDS,
  renderGroups,
  rowProminence,
  rowState,
  STATUS_PRIORITY,
  selectVisibleThreads,
  settledStatus,
  statusFromIndicator,
  threadStatus,
  threadsWithStatus,
} from "../../src/model.ts";
import { IDLE_ACTIVITY, NOW, type SmokeCheck, thread } from "./fixtures.ts";

export const modelChecks: readonly SmokeCheck[] = [
  [
    "new threads precede saved order and keep creation order without activity reshuffles",
    () => {
      const old = { id: "old", createdAt: 1 };
      const recent = { id: "recent", createdAt: 2 };
      const newest = { id: "newest", createdAt: 3 };
      assert.deepEqual(
        [old, newest, recent].sort((a, b) => compareThreadOrder(a, b, ["old"])),
        [newest, recent, old],
      );
      assert.ok(compareThreadOrder(old, recent, ["old", "recent"]) < 0);
    },
  ],
  [
    "dropping on a thread or its project respects parent relationships",
    () => {
      const threads = [
        thread("root", "p", 1),
        thread("child", "p", 1, { parentThreadId: "root" }),
        thread("grandchild", "p", 1, { parentThreadId: "child" }),
        thread("other", "q", 1),
      ];
      assert.equal(canDrop(threads, "child", { kind: "project", id: "p" }), true);
      assert.equal(canDrop(threads, "child", { kind: "project", id: "q" }), false);
      assert.equal(canDrop(threads, "root", { kind: "project", id: "p" }), false);
      assert.equal(canDrop(threads, "root", { kind: "thread", id: "grandchild" }), false);
      assert.equal(canDrop(threads, "child", { kind: "thread", id: "root" }), false);
      assert.equal(canDrop(threads, "child", { kind: "thread", id: "other" }), true);
    },
  ],
  [
    "projects keep a stable order regardless of activity",
    () => {
      const projects = [
        { id: "old", name: "Old", isPersonal: false },
        { id: "busy", name: "Busy", isPersonal: false },
        { id: "empty", name: "Empty", isPersonal: false },
      ];
      const { projects: groups } = buildGroups(
        [thread("a", "old", 300), thread("b", "busy", 2), thread("c", "old", 60)],
        projects,
      );
      assert.deepEqual(
        groups.map((group) => group.key),
        ["busy", "empty", "old"],
      );
    },
  ],
  [
    "threads keep a stable order with children nested",
    () => {
      const { projects: groups } = buildGroups(
        [
          thread("parent", "p", 500),
          thread("child", "p", 1, { parentThreadId: "parent" }),
          thread("solo", "p", 30),
        ],
        [{ id: "p", name: "P", isPersonal: false }],
      );
      const roots = groups[0]?.roots ?? [];
      assert.deepEqual(
        roots.map((node) => node.thread.id),
        ["parent", "solo"],
      );
      assert.equal(roots[0]?.children[0]?.thread.id, "child");
    },
  ],
  [
    "attention time does not change order",
    () => {
      const { projects: groups } = buildGroups(
        [thread("x", "p", 100), thread("y", "p", 200, { latestAttentionAt: NOW - MINUTE_MS })],
        [{ id: "p", name: "P", isPersonal: false }],
      );
      assert.equal(groups[0]?.roots[0]?.thread.id, "x");
    },
  ],
  [
    "pinned threads leave their project; hidden and archived threads never show",
    () => {
      const { pinned, projects: groups } = buildGroups(
        [
          thread("pin", "p", 5, { isPinned: true }),
          thread("hid", "p", 1, { isHidden: true }),
          thread("arc", "p", 1, { isArchived: true }),
          thread("keep", "p", 9),
        ],
        [{ id: "p", name: "P", isPersonal: false }],
      );
      assert.deepEqual(
        pinned.threads.map((t) => t.id),
        ["pin"],
      );
      assert.deepEqual(
        groups[0]?.threads.map((t) => t.id),
        ["keep"],
      );
    },
  ],
  [
    "orphans and parent cycles stay visible as roots",
    () => {
      const { projects: groups } = buildGroups(
        [
          thread("orphan", "p", 1, { parentThreadId: "gone" }),
          thread("c1", "p", 2, { parentThreadId: "c2" }),
          thread("c2", "p", 3, { parentThreadId: "c1" }),
        ],
        [{ id: "p", name: "P", isPersonal: false }],
      );
      const ids = new Set<string>();
      const walk = (nodes: NonNullable<(typeof groups)[0]>["roots"]) => {
        for (const node of nodes) {
          ids.add(node.thread.id);
          walk(node.children);
        }
      };
      walk(groups[0]?.roots ?? []);
      assert.deepEqual([...ids].sort(), ["c1", "c2", "orphan"]);
    },
  ],
  [
    "the personal project takes bb's Threads label, never null",
    () => {
      const personal = { id: "me", name: null as unknown as string, isPersonal: true };
      const { projects: groups } = buildGroups([thread("t", "me", 1)], [personal]);
      assert.equal(groups[0] && projectName(groups[0]), "Threads");
    },
  ],
  [
    "a thread of an unknown project keeps a group",
    () => {
      const { projects: groups } = buildGroups([thread("t", "late", 1)], []);
      assert.equal(groups[0]?.key, "late");
      assert.equal(groups[0]?.kind, "pending");
    },
  ],
  [
    "indicators map to status classes; unknown kinds fall back to idle",
    () => {
      assert.equal(statusFromIndicator("waiting-for-input"), "needs-input");
      assert.equal(statusFromIndicator("unread-error"), "error");
      assert.equal(statusFromIndicator("queued-failed"), "error");
      assert.equal(statusFromIndicator("runtime"), "working");
      assert.equal(statusFromIndicator("workflow"), "background");
      assert.equal(statusFromIndicator("queued-waiting"), "queued");
      assert.equal(statusFromIndicator("unread-success"), "unread");
      assert.equal(statusFromIndicator("some-future-kind"), "idle");
    },
  ],
  [
    "counts and the filter hold the unread state while background work is live",
    () => {
      // A provider ends a turn and starts the next by itself when a background
      // task returns. In that gap bb reports the unread dot over the live task.
      const { projects: groups, counts } = buildGroups(
        [
          thread("agent", "p", 1, {
            indicator: "unread-success",
            activity: { ...IDLE_ACTIVITY, backgroundAgents: 1 },
          }),
          thread("command", "p", 2, {
            indicator: "unread-success",
            activity: { ...IDLE_ACTIVITY, backgroundCommands: 2 },
          }),
          thread("done", "p", 3, { indicator: "unread-success" }),
          // Live work never hides a state that outranks it in bb's order.
          thread("failed", "p", 4, {
            indicator: "unread-error",
            activity: { ...IDLE_ACTIVITY, backgroundAgents: 1 },
          }),
        ],
        [{ id: "p", name: "P", isPersonal: false }],
      );
      const group = groups[0];
      assert.ok(group);
      assert.deepEqual(
        threadsWithStatus(group, "background").map((t) => t.id),
        ["agent", "command"],
      );
      assert.deepEqual(
        threadsWithStatus(group, "unread").map((t) => t.id),
        ["done"],
      );
      assert.equal(group.counts.get("background"), 2);
      assert.equal(counts.get("unread"), 1);
      assert.equal(counts.get("error"), 1);
    },
  ],
  [
    "a thread reads as unread only when its turn has fully completed",
    () => {
      const status = (
        indicator: Parameters<typeof threadStatus>[0]["indicator"],
        activity = IDLE_ACTIVITY,
      ) => threadStatus({ indicator, activity });
      const oneCommand = { ...IDLE_ACTIVITY, backgroundCommands: 1 };
      // An intermediate message: the turn is still open.
      assert.equal(status("runtime"), "working");
      // A silent continuation: the turn ended, but the command it waits for
      // is live, and the agent starts again when it returns. No clock is an
      // input, so this holds for as long as the command is live.
      assert.equal(status("unread-success", oneCommand), "background");
      // Genuine completion: the turn ended and nothing is live.
      assert.equal(status("unread-success"), "unread");
      // A read thread with live work was never unread; it stays background.
      assert.equal(status("background-command", oneCommand), "background");
    },
  ],
  [
    "only the unread state yields to live work",
    () => {
      const live = { activity: { ...IDLE_ACTIVITY, backgroundCommands: 1 } };
      const idle = { activity: IDLE_ACTIVITY };
      assert.equal(settledStatus("unread", live), "background");
      assert.equal(settledStatus("unread", idle), "unread");
      for (const kind of STATUS_PRIORITY.filter((other) => other !== "unread")) {
        assert.equal(settledStatus(kind, live), kind);
      }
    },
  ],
  [
    "a row's label follows the state it shows",
    () => {
      const live = { activity: { ...IDLE_ACTIVITY, backgroundAgents: 1 } };
      const unread = { indicator: "unread-success", label: "Unread thread succeeded" };
      // Held back: bb's label names the dot the row no longer shows.
      assert.deepEqual(rowState({ ...unread, rowStatus: null }, live), {
        kind: "background",
        label: "Background",
      });
      // Not held back: bb's own label stays.
      // The row's own thread is the only input, so a collapsed sub-thread's
      // work cannot reach this state.
      assert.deepEqual(rowState({ ...unread, rowStatus: null }, { activity: IDLE_ACTIVITY }), {
        kind: "unread",
        label: "Unread thread succeeded",
      });
      // Another plugin's status is what the row draws, so its label wins.
      assert.deepEqual(
        rowState(
          { indicator: "unread-success", label: "Syncing", rowStatus: { label: "Syncing" } },
          live,
        ),
        { kind: "background", label: "Syncing" },
      );
      assert.deepEqual(rowState({ indicator: "none", label: null, rowStatus: null }, live), {
        kind: "idle",
        label: "Idle",
      });
    },
  ],
  [
    "ages read as bb-style compact labels",
    () => {
      assert.equal(formatAge(NOW - 10_000, NOW), "now");
      assert.equal(formatAge(NOW - 5 * MINUTE_MS, NOW), "5m");
      assert.equal(formatAge(NOW - 3 * HOUR_MS, NOW), "3h");
      assert.equal(formatAge(NOW - 2 * DAY_MS, NOW), "2d");
      assert.equal(formatAge(NOW + MINUTE_MS, NOW), "now");
    },
  ],
  [
    "chip states run in attention order and leave out the calm states",
    () => {
      assert.deepEqual(ROLLUP_KINDS, [
        "needs-input",
        "error",
        "working",
        "queued",
        "background",
        "unread",
      ]);
    },
  ],
  [
    "the open thread's ancestors are found, and a parent cycle ends",
    () => {
      const threads = [
        thread("root", "p", 1),
        thread("mid", "p", 1, { parentThreadId: "root" }),
        thread("leaf", "p", 1, { parentThreadId: "mid" }),
        thread("c1", "p", 1, { parentThreadId: "c2" }),
        thread("c2", "p", 1, { parentThreadId: "c1" }),
      ];
      assert.deepEqual([...ancestorIds(threads, "leaf")].sort(), ["mid", "root"]);
      assert.deepEqual([...ancestorIds(threads, "root")], []);
      assert.deepEqual([...ancestorIds(threads, null)], []);
      assert.deepEqual([...ancestorIds(threads, "c1")].sort(), ["c1", "c2"]);
      // Walked over one group's threads, a chain through a thread outside the
      // group (archived, pinned) stops there, as the rendered tree does.
      const withoutMid = threads.filter((t) => t.id !== "mid");
      assert.deepEqual([...ancestorIds(withoutMid, "leaf")], ["mid"]);
    },
  ],
  [
    "a status filter preserves matching thread order",
    () => {
      const { projects: groups } = buildGroups(
        [
          thread("b", "p", 5, { indicator: "unread-success" }),
          thread("a", "p", 5, { indicator: "unread-success", parentThreadId: "z" }),
          thread("z", "p", 1, { indicator: "unread-success" }),
          thread("busy", "p", 0, { indicator: "runtime" }),
        ],
        [{ id: "p", name: "P", isPersonal: false }],
      );
      const group = groups[0];
      assert.ok(group);
      assert.equal(group.kind, "project");
      assert.deepEqual(
        threadsWithStatus(group, "unread").map((t) => t.id),
        ["b", "a", "z"],
      );
      assert.equal(group.counts.get("unread"), 3);
      assert.equal(group.counts.get("working"), 1);
    },
  ],
  [
    "a group's body: tree, filter matches with the open thread, or left out",
    () => {
      const busy = thread("busy", "p", 0, { indicator: "runtime" });
      const open = thread("open", "p", 3);
      const done = thread("done", "p", 9, { indicator: "unread-success" });
      const other = thread("other", "other-project", 1);
      const { pinned, projects: groups } = buildGroups(
        [busy, open, done],
        [{ id: "p", name: "P", isPersonal: false }],
      );
      const group = groups[0];
      assert.ok(group);
      const ids = (view: ReturnType<typeof groupView>) =>
        view && view.mode === "flat" ? view.threads.map((t) => t.id) : view;
      const expandedView = groupView(group, "all", false, open);
      assert.equal(expandedView?.mode, "tree");
      assert.equal(expandedView?.expanded, true);
      assert.equal(expandedView?.toggleLocked, false);
      // Visible open thread does not duplicate in roots.
      assert.deepEqual(
        expandedView?.mode === "tree" ? expandedView.roots.map((n) => n.thread.id) : [],
        ["busy", "done", "open"],
      );
      // The header agrees with the body: closed when collapsed, locked open under a filter.
      assert.equal(groupView(group, "all", true, open)?.expanded, false);
      assert.equal(groupView(group, "working", true, open)?.expanded, true);
      assert.equal(groupView(group, "working", true, open)?.toggleLocked, true);
      // Collapsed: only the open thread stays; none open, an empty body.
      assert.deepEqual(ids(groupView(group, "all", true, open)), ["open"]);
      assert.deepEqual(ids(groupView(group, "all", true, null)), []);
      // Filtered: matches plus the open thread first, collapse ignored.
      assert.deepEqual(ids(groupView(group, "working", true, open)), ["open", "busy"]);
      assert.deepEqual(ids(groupView(group, "working", false, busy)), ["busy"]);
      // No match and the open thread elsewhere: the group is left out.
      assert.equal(groupView(group, "needs-input", false, other), null);
      // Empty Pinned has no header, as in bb's list.
      assert.equal(groupView(pinned, "all", false, null), null);
    },
  ],
  [
    "row prominence dims resting agent rows while preserving active, menu, urgent, user, and automation states",
    () => {
      assert.equal(isUrgentStatus("needs-input"), true);
      assert.equal(isUrgentStatus("error"), true);
      assert.equal(isUrgentStatus("working"), false);
      assert.equal(isUrgentStatus("unread"), false);

      const base = {
        kind: "idle" as const,
        isActive: false,
        isUnread: false,
        isMenuOpen: false,
      };
      // Regular and automation rows never dim; unread or active makes them prominent.
      assert.equal(rowProminence({ ...base, origin: "user" }), "normal");
      assert.equal(rowProminence({ ...base, origin: "user", isUnread: true }), "prominent");
      assert.equal(rowProminence({ ...base, origin: "automation" }), "normal");
      assert.equal(rowProminence({ ...base, origin: "automation", isUnread: true }), "prominent");

      // Resting agent rows dim even when unread or working; open menus lift to normal without bolding.
      assert.equal(rowProminence({ ...base, origin: "agent" }), "dimmed");
      assert.equal(rowProminence({ ...base, origin: "agent", kind: "working" }), "dimmed");
      assert.equal(
        rowProminence({ ...base, origin: "agent", kind: "unread", isUnread: true }),
        "dimmed",
      );
      assert.equal(
        rowProminence({ ...base, origin: "agent", isUnread: true, isMenuOpen: true }),
        "normal",
      );
      assert.equal(rowProminence({ ...base, origin: "agent", isActive: true }), "prominent");

      // Urgent states (needs-input, error, or plugin error rowStatus) never dim.
      assert.equal(rowProminence({ ...base, origin: "agent", kind: "needs-input" }), "normal");
      assert.equal(
        rowProminence({ ...base, origin: "agent", kind: "error", isUnread: true }),
        "prominent",
      );
      assert.equal(rowProminence({ ...base, origin: "agent", rowStatusTone: "error" }), "normal");
      assert.equal(rowProminence({ ...base, origin: "agent", rowStatusTone: "running" }), "dimmed");
    },
  ],
  [
    "agent visibility toggle partitions live agent threads and tracks settled hidden counts",
    () => {
      const threads = [
        thread("u_parent", "p1", 30),
        thread("a_child", "p1", 1, { parentThreadId: "u_parent", indicator: "runtime" }),
        thread("u_fork", "p1", 20, { parentThreadId: "a_child", originKind: "fork" }),
        thread("auto_live", "p1", 15, { originPluginId: "automations" }),
        thread("auto_stored", "p1", 16),
        thread("a_standalone", "p2", 2, {
          indicator: "unread-success",
          activity: { ...IDLE_ACTIVITY, backgroundAgents: 1 },
        }),
        thread("a_plugin", "p2", 3, { originPluginId: "super-agent", indicator: "runtime" }),
        thread("a_archived", "p2", 0, { lifecycleOwnerThreadId: "u_parent", isArchived: true }),
        thread("a_hidden", "p2", 0, { lifecycleOwnerThreadId: "u_parent", isHidden: true }),
      ];
      const storedOrigins = { a_standalone: "agent" as const, auto_stored: "automation" as const };

      const hidden = selectVisibleThreads(threads, storedOrigins, false);
      assert.equal(hidden.agentCount, 3);
      assert.deepEqual(
        hidden.visible.map((t) => t.id),
        ["u_parent", "u_fork", "auto_live", "auto_stored"],
      );
      assert.equal(hidden.hiddenAgentCounts.get("working"), 2);
      // Settled status applies to hidden agent counts: unread + live background agent -> background.
      assert.equal(hidden.hiddenAgentCounts.get("background"), 1);
      assert.equal(hidden.hiddenAgentCounts.get("unread"), undefined);

      const shown = selectVisibleThreads(threads, storedOrigins, true);
      assert.equal(shown.agentCount, 3);
      assert.equal(shown.hiddenAgentCounts.size, 0);
      assert.equal(shown.visible.length, 7);

      // Cold-load origin gate only waits when a visible thread has no live origin field.
      assert.equal(hasUnclassifiedVisibleThread([thread("u", "p1", 1)]), true);
      assert.equal(
        hasUnclassifiedVisibleThread([
          thread("auto", "p1", 1, { originPluginId: "automations" }),
          thread("child", "p1", 1, { parentThreadId: "u" }),
          thread("archived_u", "p1", 1, { isArchived: true }),
        ]),
        false,
      );
    },
  ],
  [
    "hidden agent threads stay out of counts, children, and sort order until toggled on",
    () => {
      const projects = [
        { id: "p1", name: "Main", isPersonal: false },
        { id: "p2", name: "AgentOnly", isPersonal: false },
      ];
      const threads = [
        thread("u_parent", "p1", 30),
        thread("a_child", "p1", 1, { parentThreadId: "u_parent", indicator: "runtime" }),
        thread("u_fork_of_agent", "p1", 20, { parentThreadId: "a_child", originKind: "fork" }),
        thread("auto_1", "p1", 15, {
          originPluginId: "automations",
          indicator: "unread-success",
        }),
        thread("a_standalone", "p2", 2, { indicator: "runtime" }),
      ];
      const storedOrigins = { a_standalone: "agent" as const };

      const hiddenGroups = buildGroups(
        selectVisibleThreads(threads, storedOrigins, false).visible,
        projects,
      );
      assert.deepEqual(
        hiddenGroups.projects.map((g) => g.key),
        ["p1", "p2"],
      );
      assert.equal(hiddenGroups.counts.get("working"), undefined);
      assert.equal(hiddenGroups.counts.get("unread"), 1);
      const p1Hidden = hiddenGroups.projects[0];
      assert.ok(p1Hidden);
      // UI fork of hidden agent parent promotes to a root instead of disappearing.
      assert.deepEqual(
        p1Hidden.roots.map((n) => n.thread.id),
        ["auto_1", "u_fork_of_agent", "u_parent"],
      );
      assert.equal(p1Hidden.roots[2]?.children.length, 0);

      const shownGroups = buildGroups(
        selectVisibleThreads(threads, storedOrigins, true).visible,
        projects,
      );
      assert.equal(shownGroups.counts.get("working"), 2);
      const p1Shown = shownGroups.projects.find((g) => g.key === "p1");
      assert.ok(p1Shown);
      assert.equal(p1Shown.roots[1]?.thread.id, "u_parent");
      assert.equal(p1Shown.roots[1]?.children[0]?.thread.id, "a_child");
      assert.equal(p1Shown.roots[1]?.children[0]?.children[0]?.thread.id, "u_fork_of_agent");
    },
  ],
  [
    "a hidden active agent thread stays visible in its owning group without altering counts or sort",
    () => {
      const projects = [
        { id: "p1", name: "Main", isPersonal: false },
        { id: "p2", name: "Quiet", isPersonal: false },
      ];
      const uMain = thread("u_main", "p1", 20);
      const aQuiet = thread("a_quiet", "p2", 1, {
        lifecycleOwnerThreadId: "u_main",
        indicator: "runtime",
      });
      const aPinned = thread("a_pinned", "p1", 2, {
        lifecycleOwnerThreadId: "u_main",
        isPinned: true,
      });
      const aPending = thread("a_pending", "p_late", 3, { lifecycleOwnerThreadId: "u_main" });
      const { visible } = selectVisibleThreads([uMain, aQuiet, aPinned, aPending], {}, false);
      const groups = buildGroups(visible, projects);
      assert.deepEqual(
        groups.projects.map((g) => g.key),
        ["p1", "p2"],
      );
      assert.equal(groups.counts.get("working"), undefined);

      const rowIds = (view: ReturnType<typeof groupView>) =>
        view === null
          ? null
          : view.mode === "tree"
            ? view.roots.map((n) => n.thread.id)
            : view.threads.map((t) => t.id);

      // Known project group: visible in expanded, collapsed, and filtered views without affecting counts.
      const p1 = groups.projects[0];
      const p2 = groups.projects[1];
      assert.ok(p1 && p2);
      assert.equal(p2.counts.size, 0);
      assert.deepEqual(rowIds(groupView(p2, "all", false, aQuiet)), ["a_quiet"]);
      assert.deepEqual(rowIds(groupView(p1, "all", false, aQuiet)), ["u_main"]);
      assert.deepEqual(rowIds(groupView(p2, "all", true, aQuiet)), ["a_quiet"]);
      assert.deepEqual(rowIds(groupView(p2, "unread", false, aQuiet)), ["a_quiet"]);

      // Pinned agent thread keeps Pinned rendered even when no non-agent pinned threads exist.
      assert.deepEqual(rowIds(groupView(groups.pinned, "all", false, aPinned)), ["a_pinned"]);

      // Unloaded project with only the hidden active agent thread gets a pending group.
      const rendered = renderGroups(groups, aPending);
      const pendingGroup = rendered.find((g) => g.key === "p_late");
      assert.equal(pendingGroup?.kind, "pending");
      assert.deepEqual(pendingGroup && rowIds(groupView(pendingGroup, "all", false, aPending)), [
        "a_pending",
      ]);

      // Archived or bb-hidden active threads are ignored by groupView and renderGroups.
      const archived = thread("a_archived", "p2", 1, { isArchived: true });
      const bbHidden = thread("a_bb_hidden", "p_late", 1, { isHidden: true });
      const archivedPinned = thread("a_archived_pin", "p1", 1, {
        isPinned: true,
        isArchived: true,
      });
      assert.deepEqual(rowIds(groupView(p2, "all", false, archived)), []);
      assert.deepEqual(rowIds(groupView(p2, "all", true, archived)), []);
      assert.equal(groupView(groups.pinned, "all", false, archivedPinned), null);
      assert.equal(
        renderGroups(groups, bbHidden).some((g) => g.key === "p_late"),
        false,
      );
    },
  ],
];
