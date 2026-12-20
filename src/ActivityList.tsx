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
import { FlatThreadRow, GroupSection, useRowContext } from "./GroupSection.tsx";
import {
  buildGroups,
  compareThreadOrder,
  hasUnclassifiedVisibleThread,
  renderGroups,
  STATUS_LABEL,
  type StatusFilter,
  type StatusKind,
  selectVisibleThreads,
  threadActivityAt,
  threadStatus,
} from "./model.ts";
import { EMPTY_ORIGINS } from "./origin.ts";
import { originRpcContract } from "./origin-contract.ts";
import { useListPrefs } from "./prefs.ts";
import { setProjectParent } from "./project-tree.ts";
import { cx, FOCUS_RING } from "./ui.ts";

/** Inline action link style shared by the empty status-filter notice buttons. */
const EMPTY_NOTICE_ACTION_CLASS = cx(
  "rounded-sm underline underline-offset-2 hover:text-sidebar-foreground",
  FOCUS_RING,
);

function canReorderThreads(
  source: ReturnType<typeof useSidebarThreads>["threads"][number] | undefined,
  destination: ReturnType<typeof useSidebarThreads>["threads"][number] | undefined,
): boolean {
  return !!(
    source &&
    destination &&
    source.id !== destination.id &&
    source.projectId === destination.projectId &&
    source.parentThreadId === destination.parentThreadId &&
    source.isPinned === destination.isPinned
  );
}

function useThreadDrag(
  threads: ReturnType<typeof useSidebarThreads>["threads"],
  reorder: (
    kind: "threadOrder",
    ids: readonly string[],
    id: string,
    target: string,
    after: boolean,
  ) => void,
) {
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x: number; y: number; pointerId: number } | null>(null);
  const suppressClick = useRef(false);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [dragError, setDragError] = useState<string | null>(null);
  useThreadDragEvents(threads, reorder, listRef, drag, suppressClick, setDropTarget, setDragError);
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
  return { listRef, drag, suppressClick, dragError };
}

function isNearRowEdge(rect: DOMRect, y: number): boolean {
  return y < rect.top + rect.height * 0.3 || y > rect.bottom - rect.height * 0.3;
}

function targetAt(
  listRef: React.RefObject<HTMLDivElement | null>,
  x: number,
  y: number,
): DropTarget | null {
  const element = document
    .elementFromPoint(x, y)
    ?.closest<HTMLElement>("[data-drag-thread-id], [data-drop-project-id]");
  if (!element || !listRef.current?.contains(element)) return null;
  const threadId = element.getAttribute("data-drag-thread-id");
  const projectId = element.getAttribute("data-drop-project-id");
  return threadId
    ? { kind: "thread", id: threadId }
    : projectId
      ? { kind: "project", id: projectId }
      : null;
}

function useThreadDragEvents(
  threads: ReturnType<typeof useSidebarThreads>["threads"],
  reorder: (
    kind: "threadOrder",
    ids: readonly string[],
    id: string,
    target: string,
    after: boolean,
  ) => void,
  listRef: React.RefObject<HTMLDivElement | null>,
  drag: React.MutableRefObject<{ id: string; x: number; y: number; pointerId: number } | null>,
  suppressClick: React.MutableRefObject<boolean>,
  setDropTarget: React.Dispatch<React.SetStateAction<DropTarget | null>>,
  setDragError: React.Dispatch<React.SetStateAction<string | null>>,
) {
  const sdk = useSdk();
  useEffect(() => {
    function move(event: PointerEvent) {
      const current = drag.current;
      if (!current || event.pointerId !== current.pointerId) return;
      const moved = Math.hypot(event.clientX - current.x, event.clientY - current.y) >= 6;
      const target = moved ? targetAt(listRef, event.clientX, event.clientY) : null;
      setDropTarget(canDrop(threads, current.id, target) ? target : null);
    }
    function end(event: PointerEvent) {
      const current = drag.current;
      if (!current || event.pointerId !== current.pointerId) return;
      drag.current = null;
      setDropTarget(null);
      const target = targetAt(listRef, event.clientX, event.clientY);
      const source = threads.find((thread) => thread.id === current.id);
      const destination =
        target?.kind === "thread" ? threads.find((thread) => thread.id === target.id) : undefined;
      const element = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-drag-thread-id]");
      const rect = element?.getBoundingClientRect();
      const edge = rect && isNearRowEdge(rect, event.clientY);
      if (
        Math.hypot(event.clientX - current.x, event.clientY - current.y) >= 6 &&
        canReorderThreads(source, destination) &&
        source &&
        destination &&
        rect &&
        edge
      ) {
        reorder(
          "threadOrder",
          [...threads]
            .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
            .map((thread) => thread.id),
          source.id,
          destination.id,
          event.clientY > rect.top + rect.height / 2,
        );
        suppressClick.current = true;
        setTimeout(() => {
          suppressClick.current = false;
        }, 0);
        return;
      }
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
  }, [sdk, threads, reorder, listRef, drag, suppressClick, setDropTarget, setDragError]);
}

function useOrderedGroups(
  hostThreads: ReturnType<typeof useSidebarThreads>["threads"],
  visible: ReturnType<typeof useSidebarThreads>["threads"],
  projects: ReturnType<typeof useSidebarThreads>["projects"],
  hostId: string | null,
  prefs: ReturnType<typeof useListPrefs>["prefs"],
) {
  const groups = useMemo(() => {
    const projectIds = new Set(hostThreads.map((thread) => thread.projectId));
    const result = buildGroups(
      visible,
      hostId === null ? projects : projects.filter((project) => projectIds.has(project.id)),
    );
    const compare = (order: readonly string[]) => (a: string, b: string) => {
      const ai = order.indexOf(a);
      const bi = order.indexOf(b);
      return (
        (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi) ||
        a.localeCompare(b)
      );
    };
    const threadCompare = (a: (typeof hostThreads)[number], b: (typeof hostThreads)[number]) =>
      compareThreadOrder(a, b, prefs.threadOrder);
    const sortNodes = (nodes: typeof result.pinned.roots) => {
      nodes.sort((a, b) => threadCompare(a.thread, b.thread));
      for (const node of nodes) sortNodes(node.children);
    };
    for (const group of [result.pinned, ...result.projects]) {
      sortNodes(group.roots);
      group.threads.sort(threadCompare);
    }
    const projectCompare = compare(prefs.projectOrder);
    result.projects.sort((a, b) => projectCompare(a.key, b.key));
    return result;
  }, [visible, projects, prefs.threadOrder, prefs.projectOrder, hostThreads, hostId]);
  return groups;
}

function beginThreadDrag(
  event: React.PointerEvent<HTMLDivElement>,
  activity: boolean,
  drag: React.MutableRefObject<{ id: string; x: number; y: number; pointerId: number } | null>,
) {
  if (activity || event.button !== 0 || event.pointerType !== "mouse") return;
  const element = event.target as Element;
  if (element.closest("button, [role=button], input, textarea")) return;
  const row = element.closest<HTMLElement>("[data-drag-thread-id]");
  const id = row?.getAttribute("data-drag-thread-id");
  if (id)
    drag.current = {
      id,
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    };
}

function useHostChoices(
  experimental_hosts: ReturnType<typeof useSidebarThreads>["experimental_hosts"],
  threads: ReturnType<typeof useSidebarThreads>["threads"],
) {
  const hosts = useMemo(() => {
    const result = new Map((experimental_hosts ?? []).map((host) => [host.id, host.name]));
    for (const thread of threads) if (thread.host) result.set(thread.host.id, thread.host.name);
    return [...result].sort((a, b) => a[1].localeCompare(b[1]));
  }, [experimental_hosts, threads]);
  return hosts;
}

function suppressDragClick(
  event: React.MouseEvent<HTMLDivElement>,
  suppressClick: React.MutableRefObject<boolean>,
) {
  if (!suppressClick.current) return;
  event.preventDefault();
  event.stopPropagation();
  suppressClick.current = false;
}

/** The slot's root: filter bar, Pinned, then project groups by activity. */
export function ActivityList({ activeThreadId, onNavigate }: PluginThreadListProps) {
  const { status, threads, projects, experimental_hosts } = useSidebarThreads();
  const [activity, setActivity] = useState(false);
  const [hostId, setHostId] = useState<string | null>(null);
  const hosts = useHostChoices(experimental_hosts, threads);
  const hostThreads = useMemo(
    () => (hostId === null ? threads : threads.filter((thread) => thread.host?.id === hostId)),
    [threads, hostId],
  );

  const { data: originData, isLoading: originsLoading } = useRpcQuery({
    contract: originRpcContract,
    method: "listOrigins",
    input: null,
  });
  const storedOrigins = originData?.origins ?? EMPTY_ORIGINS;
  const { prefs, reorder, moveProject, toggleGroup, toggleThread, setFilter, setShowAgentThreads } =
    useListPrefs();
  const { listRef, drag, suppressClick, dragError } = useThreadDrag(threads, reorder);
  const visibleThreads = useMemo(
    () => selectVisibleThreads(hostThreads, storedOrigins, prefs.showAgentThreads),
    [hostThreads, storedOrigins, prefs.showAgentThreads],
  );
  const groups = useOrderedGroups(hostThreads, visibleThreads.visible, projects, hostId, prefs);
  const rows = useRowContext(
    activeThreadId,
    prefs.collapsedThreads,
    storedOrigins,
    toggleThread,
    onNavigate,
  );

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
  const activeThread = hostThreads.find((t) => t.id === activeThreadId) ?? null;
  return (
    <div
      ref={listRef}
      className="flex min-h-full flex-col gap-1 px-2 pb-3 text-sm"
      onPointerDownCapture={(event) => beginThreadDrag(event, activity, drag)}
      onClickCapture={(event) => suppressDragClick(event, suppressClick)}
    >
      {dragError ? (
        <p role="alert" className="px-2 text-xs text-destructive">
          {dragError}
        </p>
      ) : null}
      <FilterBar
        activity={activity}
        onToggleActivity={() => setActivity((value) => !value)}
        hosts={hosts}
        hostId={hostId}
        onHostChange={setHostId}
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
      <ThreadGroups
        activity={activity}
        visible={visibleThreads.visible}
        filter={filter}
        rows={rows}
        groups={groups}
        activeThread={activeThread}
        prefs={prefs}
        collapsedGroups={collapsedGroups}
        reorder={reorder}
        moveProject={moveProject}
        toggleGroup={toggleGroup}
      />
    </div>
  );
}

type SidebarThread = ReturnType<typeof useSidebarThreads>["threads"][number];
type ThreadGroupsProps = {
  activity: boolean;
  visible: SidebarThread[];
  filter: StatusFilter;
  rows: ReturnType<typeof useRowContext>;
  groups: ReturnType<typeof buildGroups<SidebarThread>>;
  activeThread: SidebarThread | null;
  prefs: ReturnType<typeof useListPrefs>["prefs"];
  collapsedGroups: Set<string>;
  reorder: ReturnType<typeof useListPrefs>["reorder"];
  moveProject: ReturnType<typeof useListPrefs>["moveProject"];
  toggleGroup: ReturnType<typeof useListPrefs>["toggleGroup"];
};

function ThreadGroups({
  activity,
  visible,
  filter,
  rows,
  groups,
  activeThread,
  prefs,
  collapsedGroups,
  reorder,
  moveProject,
  toggleGroup,
}: ThreadGroupsProps) {
  const [draggedProject, setDraggedProject] = useState<string | null>(null);
  const [projectDrop, setProjectDrop] = useState<{
    id: string;
    position: "before" | "after" | "inside";
  } | null>(null);

  if (activity) {
    const recent = visible
      .filter((thread) => filter === "all" || threadStatus(thread) === filter)
      .sort((a, b) => threadActivityAt(b) - threadActivityAt(a));
    if (!recent.length && filter === "all")
      return <p className="px-2 text-xs text-muted-foreground">No visible threads</p>;
    return recent.map((thread) => <FlatThreadRow key={thread.id} thread={thread} rows={rows} />);
  }
  const all = renderGroups(groups, activeThread);
  const ids = new Set(all.filter((group) => group.kind === "project").map((group) => group.key));
  const parents = new Map(
    prefs.projectParents.filter(([child, parent]) => ids.has(child) && ids.has(parent)),
  );
  const render = (parent: string | null, depth: number): React.ReactNode =>
    all
      .filter((group) => (parents.get(group.key) ?? null) === parent)
      .map((group) => (
        <ProjectGroup
          key={group.key}
          group={group}
          depth={depth}
          parents={parents}
          all={all}
          prefs={prefs}
          draggedProject={draggedProject}
          setDraggedProject={setDraggedProject}
          projectDrop={projectDrop}
          setProjectDrop={setProjectDrop}
          moveProject={moveProject}
          reorder={reorder}
          collapsedGroups={collapsedGroups}
          filter={filter}
          activeThread={activeThread}
          rows={rows}
          toggleGroup={toggleGroup}
          render={render}
        />
      ));
  return render(null, 0);
}

type ProjectDrop = { id: string; position: "before" | "after" | "inside" } | null;
type ProjectGroupProps = Pick<
  ThreadGroupsProps,
  | "prefs"
  | "moveProject"
  | "reorder"
  | "collapsedGroups"
  | "filter"
  | "activeThread"
  | "rows"
  | "toggleGroup"
> & {
  group: ReturnType<typeof renderGroups<SidebarThread>>[number];
  all: ReturnType<typeof renderGroups<SidebarThread>>;
  depth: number;
  parents: Map<string, string>;
  draggedProject: string | null;
  setDraggedProject: React.Dispatch<React.SetStateAction<string | null>>;
  projectDrop: ProjectDrop;
  setProjectDrop: React.Dispatch<React.SetStateAction<ProjectDrop>>;
  render: (parent: string | null, depth: number) => React.ReactNode;
};

function handleProjectDragOver(
  event: React.DragEvent<HTMLFieldSetElement>,
  {
    draggedProject,
    group,
    parents,
    prefs,
    setProjectDrop,
  }: Pick<ProjectGroupProps, "draggedProject" | "group" | "parents" | "prefs" | "setProjectDrop">,
) {
  if (!draggedProject || group.kind !== "project") return;
  if (draggedProject === group.key) {
    event.stopPropagation();
    setProjectDrop(null);
    return;
  }
  const header = (event.target as Element).closest<HTMLElement>("[data-drop-project-id]");
  if (header?.getAttribute("data-drop-project-id") !== group.key) {
    event.stopPropagation();
    setProjectDrop(null);
    return;
  }
  const rect = header.getBoundingClientRect();
  const sameParent = (parents.get(draggedProject) ?? null) === (parents.get(group.key) ?? null);
  const position =
    sameParent && event.clientY < rect.top + rect.height * 0.3
      ? "before"
      : sameParent && event.clientY > rect.bottom - rect.height * 0.3
        ? "after"
        : "inside";
  if (
    position === "inside" &&
    ((parents.get(draggedProject) ?? null) === group.key ||
      setProjectParent(prefs.projectParents, draggedProject, group.key) === prefs.projectParents)
  ) {
    event.stopPropagation();
    setProjectDrop(null);
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = "move";
  setProjectDrop((current) =>
    current?.id === group.key && current.position === position
      ? current
      : { id: group.key, position },
  );
}

function ProjectGroup({
  group,
  all,
  depth,
  parents,
  prefs,
  draggedProject,
  setDraggedProject,
  projectDrop,
  setProjectDrop,
  moveProject,
  reorder,
  collapsedGroups,
  filter,
  activeThread,
  rows,
  toggleGroup,
  render,
}: ProjectGroupProps) {
  return (
    <fieldset
      className="relative min-w-0"
      style={{ marginLeft: depth ? 12 : 0 }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setProjectDrop(null);
      }}
      onDragOver={(event) =>
        handleProjectDragOver(event, { draggedProject, group, parents, prefs, setProjectDrop })
      }
      onDrop={(event) => {
        if (!draggedProject || projectDrop?.id !== group.key) return;
        event.preventDefault();
        event.stopPropagation();
        if (projectDrop.position === "inside") moveProject(draggedProject, group.key);
        else
          reorder(
            "projectOrder",
            all.filter((item) => item.kind === "project").map((item) => item.key),
            draggedProject,
            group.key,
            projectDrop.position === "after",
          );
        setProjectDrop(null);
        setDraggedProject(null);
      }}
    >
      {projectDrop?.id === group.key && projectDrop.position === "before" ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 rounded bg-primary"
        />
      ) : null}
      <fieldset
        className="min-w-0"
        onDragStart={(event) => {
          if (
            group.kind !== "project" ||
            !(event.target as Element).closest("[data-drop-project-id]")
          ) {
            event.preventDefault();
            return;
          }
          event.stopPropagation();
          event.dataTransfer.setData("text/plain", group.key);
          setDraggedProject(group.key);
        }}
        onDragEnd={() => {
          setDraggedProject(null);
          setProjectDrop(null);
        }}
      >
        <GroupSection
          group={group}
          projectDropInside={projectDrop?.id === group.key && projectDrop.position === "inside"}
          filter={filter}
          collapsed={collapsedGroups.has(group.key)}
          activeThread={activeThread}
          rows={rows}
          onToggleGroup={toggleGroup}
          onMoveToRoot={parents.has(group.key) ? () => moveProject(group.key, null) : undefined}
        />
      </fieldset>
      {!collapsedGroups.has(group.key) ? render(group.key, depth + 1) : null}
      {projectDrop?.id === group.key && projectDrop.position === "after" ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-0.5 rounded bg-primary"
        />
      ) : null}
    </fieldset>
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
