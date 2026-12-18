// The replacement sidebar list. It keeps bb's row anatomy and host behavior by
// rendering bb's own components where the SDK offers them. What changes:
// groups and rows sort by activity, statuses get theme-token colors, group
// headers roll up the states inside them, chips filter by state, and an agent
// toggle hides agent-spawned threads by default until expanded on demand.
import {
  type PluginThreadListProps,
  experimental_useRpcQuery as useRpcQuery,
  useSdk,
  experimental_useSidebarThreads as useSidebarThreads,
} from "@get-bb/plugin-sdk/app";
import { useEffect, useMemo, useRef, useState } from "react";
import { canDrop, type DropTarget } from "./drop-target.ts";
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
  const sdk = useSdk();
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x: number; y: number; pointerId: number } | null>(null);
  const suppressClick = useRef(false);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [dragError, setDragError] = useState<string | null>(null);
  useEffect(() => {
    function targetAt(x: number, y: number): DropTarget | null {
      const element = document
        .elementFromPoint(x, y)
        ?.closest<HTMLElement>("[data-sidebar-thread-id], [data-drop-project-id]");
      if (!element || !listRef.current?.contains(element)) return null;
      const threadId = element.getAttribute("data-sidebar-thread-id");
      const projectId = element.getAttribute("data-drop-project-id");
      return threadId
        ? { kind: "thread", id: threadId }
        : projectId
          ? { kind: "project", id: projectId }
          : null;
    }
    function move(event: PointerEvent) {
      const current = drag.current;
      if (!current || event.pointerId !== current.pointerId) return;
      const moved = Math.hypot(event.clientX - current.x, event.clientY - current.y) >= 6;
      const target = moved ? targetAt(event.clientX, event.clientY) : null;
      setDropTarget(canDrop(threads, current.id, target) ? target : null);
    }
    function end(event: PointerEvent) {
      const current = drag.current;
      if (!current || event.pointerId !== current.pointerId) return;
      drag.current = null;
      setDropTarget(null);
      const target = targetAt(event.clientX, event.clientY);
      if (
        Math.hypot(event.clientX - current.x, event.clientY - current.y) < 6 ||
        !target ||
        !canDrop(threads, current.id, target)
      )
        return;
      suppressClick.current = true;
      setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      setDragError(null);
      void sdk.threads
        .update({
          threadId: current.id,
          parentThreadId: target.kind === "thread" ? target.id : null,
        })
        .catch((error: unknown) => {
          setDragError(
            `Could not move thread: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
    }
    function cancel() {
      drag.current = null;
      setDropTarget(null);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [sdk, threads]);
  useEffect(() => {
    const root = listRef.current;
    const attribute =
      dropTarget?.kind === "project" ? "data-drop-project-id" : "data-sidebar-thread-id";
    const target =
      dropTarget &&
      root?.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(dropTarget.id)}"]`);
    target?.setAttribute("data-drop-target", "true");
    return () => target?.removeAttribute("data-drop-target");
  }, [dropTarget]);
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
    <div
      ref={listRef}
      className="flex min-h-full flex-col gap-1 px-2 pb-3 text-sm"
      onPointerDownCapture={(event) => {
        if (event.button !== 0 || event.pointerType !== "mouse") return;
        const anchor = (event.target as Element).closest<HTMLElement>("[data-sidebar-thread-id]");
        const id = anchor?.getAttribute("data-sidebar-thread-id");
        if (id)
          drag.current = {
            id,
            x: event.clientX,
            y: event.clientY,
            pointerId: event.pointerId,
          };
      }}
      onClickCapture={(event) => {
        if (suppressClick.current) {
          event.preventDefault();
          event.stopPropagation();
          suppressClick.current = false;
        }
      }}
    >
      {dragError ? (
        <p role="alert" className="px-2 text-xs text-destructive">
          {dragError}
        </p>
      ) : null}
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
