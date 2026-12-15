// The replacement sidebar list. It keeps bb's row anatomy and host behavior by
// rendering bb's own components where the SDK offers them. What changes:
// groups and rows sort by activity, statuses get theme-token colors, group
// headers roll up the states inside them, chips filter by state, and an agent
// toggle hides agent-spawned threads by default until expanded on demand.
import {
  type PluginThreadListProps,
  experimental_useRpcQuery as useRpcQuery,
  experimental_useSidebarThreads as useSidebarThreads,
} from "@get-bb/plugin-sdk/app";
import { useMemo } from "react";
import { FilterBar } from "./FilterBar.tsx";
import { GroupSection, useRowContext } from "./GroupSection.tsx";
import {
  buildGroups,
  hasUnclassifiedVisibleThread,
  renderGroups,
  STATUS_LABEL,
  type StatusFilter,
  type StatusKind,
  selectVisibleThreads,
} from "./model.ts";
import { EMPTY_ORIGINS } from "./origin.ts";
import { originRpcContract } from "./origin-contract.ts";
import { useListPrefs } from "./prefs.ts";
import { cx, FOCUS_RING } from "./ui.ts";

/** Inline action link style shared by the empty status-filter notice buttons. */
const EMPTY_NOTICE_ACTION_CLASS = cx(
  "rounded-sm underline underline-offset-2 hover:text-sidebar-foreground",
  FOCUS_RING,
);

/** The slot's root: filter bar, Pinned, then project groups by activity. */
export function ActivityList({ activeThreadId, onNavigate }: PluginThreadListProps) {
  const { status, threads, projects } = useSidebarThreads();
  const { data: originData, isLoading: originsLoading } = useRpcQuery({
    contract: originRpcContract,
    method: "listOrigins",
    input: null,
  });
  const storedOrigins = originData?.origins ?? EMPTY_ORIGINS;
  const { prefs, toggleGroup, toggleThread, setFilter, setShowAgentThreads } = useListPrefs();
  const visibleThreads = useMemo(
    () => selectVisibleThreads(threads, storedOrigins, prefs.showAgentThreads),
    [threads, storedOrigins, prefs.showAgentThreads],
  );
  const groups = useMemo(
    () => buildGroups(visibleThreads.visible, projects),
    [visibleThreads.visible, projects],
  );
  const rows = useRowContext(
    activeThreadId,
    prefs.collapsedThreads,
    storedOrigins,
    toggleThread,
    onNavigate,
  );

  // Hold cold-load paint until initial stored origins settle when standalone
  // threads could be hidden by default, preventing a flash and sort jump.
  // isLoading clears on error and offline pause so the list still fails open.
  const waitingForOrigins =
    !prefs.showAgentThreads && originsLoading && hasUnclassifiedVisibleThread(threads);
  if ((status === "loading" && threads.length === 0) || waitingForOrigins) {
    return <p className="px-3 py-2 text-xs text-muted-foreground">Loading threads…</p>;
  }
  if (status === "error" && threads.length === 0) {
    return (
      <p role="alert" className="px-3 py-2 text-xs text-destructive">
        Could not load threads. bb retries on its own; reload the window if this stays.
      </p>
    );
  }

  const { filter, showAgentThreads } = prefs;
  const collapsedGroups = new Set(prefs.collapsedGroups);
  const activeThread = activeThreadId
    ? (threads.find((t) => t.id === activeThreadId) ?? null)
    : null;
  return (
    <div className="flex min-h-full flex-col gap-1 px-2 pb-3 text-sm">
      <FilterBar
        counts={groups.counts}
        filter={filter}
        onFilterChange={setFilter}
        showAgentThreads={showAgentThreads}
        agentCount={visibleThreads.agentCount}
        onShowAgentThreadsChange={setShowAgentThreads}
      />
      <EmptyFilterNotice
        filter={filter}
        counts={groups.counts}
        hiddenAgentCounts={visibleThreads.hiddenAgentCounts}
        onShowAgents={() => setShowAgentThreads(true)}
        onShowAll={() => setFilter("all")}
      />
      {renderGroups(groups, activeThread).map((group) => (
        <GroupSection
          key={group.key}
          group={group}
          filter={filter}
          collapsed={collapsedGroups.has(group.key)}
          activeThread={activeThread}
          rows={rows}
          onToggleGroup={toggleGroup}
        />
      ))}
    </div>
  );
}

/**
 * Shown when the active status filter has no visible rows, noting hidden agent
 * matches when toggling agent threads on would reveal them.
 */
function EmptyFilterNotice({
  filter,
  counts,
  hiddenAgentCounts,
  onShowAgents,
  onShowAll,
}: {
  filter: StatusFilter;
  counts: ReadonlyMap<StatusKind, number>;
  hiddenAgentCounts: ReadonlyMap<StatusKind, number>;
  onShowAgents: () => void;
  onShowAll: () => void;
}) {
  if (filter === "all" || (counts.get(filter) ?? 0) > 0) return null;
  const hiddenAgentMatches = hiddenAgentCounts.get(filter) ?? 0;
  const statusText = STATUS_LABEL[filter].toLowerCase();
  return (
    <p className="px-2 py-1 text-xs text-muted-foreground">
      {hiddenAgentMatches > 0 ? (
        <>
          No non-agent thread is {statusText} now ({hiddenAgentMatches} agent{" "}
          {hiddenAgentMatches === 1 ? "thread" : "threads"} hidden).{" "}
          <button type="button" className={EMPTY_NOTICE_ACTION_CLASS} onClick={onShowAgents}>
            Show agents
          </button>{" "}
          <span aria-hidden="true">·</span>{" "}
        </>
      ) : (
        <>No thread is {statusText} now. </>
      )}
      <button type="button" className={EMPTY_NOTICE_ACTION_CLASS} onClick={onShowAll}>
        Show all
      </button>
    </p>
  );
}
