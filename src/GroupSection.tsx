// One sidebar group: Pinned or a project. Its header carries the roll-up of
// states inside, so a collapsed project still shows what waits in it; its body
// is the activity-sorted thread tree, or a flat list while a filter is on.
import {
  experimental_Icon as Icon,
  type PluginSidebarThread,
  useBbNavigate,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import { useMemo, useState } from "react";
import {
  ancestorIds,
  groupView,
  type ProjectGroup,
  projectName,
  ROLLUP_KINDS,
  STATUS_LABEL,
  type StatusFilter,
  type StatusKind,
  type ThreadNode,
  threadActivityAt,
} from "./model.ts";
import { type OriginRecord, resolveThreadOrigin } from "./origin.ts";
import { STATUS_TONE } from "./StatusGlyph.tsx";
import { NO_THREADS, ThreadRow } from "./ThreadRow.tsx";
import { cx, FOCUS_RING, HEADER_GAP, META_TEXT, REVEAL_ON_INTENT } from "./ui.ts";

type Thread = PluginSidebarThread;
type Node = ThreadNode<Thread>;
type Group = ProjectGroup<Thread>;

/** Why a header toggle does nothing while a filter is on; it shows on hover. */
const LOCKED_TOGGLE_TITLE = "Clear the status filter to collapse groups";

/** Name and tooltip of a project's "+" button, one string so the two never differ. */
function newThreadLabel(projectName: string): string {
  return `New thread in ${projectName}`;
}

/** Callbacks and view state every row in the list shares. */
export interface RowContext {
  activeThreadId: string | null;
  collapsedThreads: ReadonlySet<string>;
  storedOrigins: OriginRecord;
  onToggleThread: (id: string) => void;
  onNavigate: () => void;
}

/** One group, the list-wide filter, and this group's saved collapse state. */
export interface GroupSectionProps {
  group: Group;
  projectDropInside?: boolean;
  filter: StatusFilter;
  collapsed: boolean;
  /** Currently open thread; kept in its owning group if visible, even when collapsed, filtered, or toggled off. */
  activeThread: Thread | null;
  rows: RowContext;
  onToggleGroup: (key: string) => void;
  onMoveToRoot?: (() => void) | undefined;
}

/** One group: header with roll-up counts, then the body groupView picks. */
export function GroupSection({
  group,
  projectDropInside,
  filter,
  collapsed,
  activeThread,
  rows,
  onToggleGroup,
  onMoveToRoot,
}: GroupSectionProps) {
  const { activeThreadId } = rows;
  // Walked over this group's threads only: a parent chain through an archived,
  // pinned, or hidden thread is cut in the tree too, so that parent must not lock.
  const openAncestors = useMemo(
    () => ancestorIds(group.threads, activeThreadId),
    [group.threads, activeThreadId],
  );
  const view = groupView(group, filter, collapsed, activeThread);
  if (view === null) return null;
  const { expanded, toggleLocked } = view;

  const body =
    view.mode === "tree"
      ? view.roots.map((node) => (
          <ThreadTree
            key={node.thread.id}
            node={node}
            depth={0}
            rows={rows}
            openAncestors={openAncestors}
          />
        ))
      : view.threads.map((thread) => <FlatThreadRow key={thread.id} thread={thread} rows={rows} />);

  return (
    <section aria-label={projectName(group)} className="flex flex-col">
      <GroupHeader
        group={group}
        projectDropInside={projectDropInside}
        expanded={expanded}
        toggleLocked={toggleLocked}
        isEmpty={group.threads.length === 0 && body.length === 0}
        onToggleGroup={onToggleGroup}
        onNavigate={rows.onNavigate}
        onMoveToRoot={onMoveToRoot}
      />
      {body.length > 0 ? <div className="flex flex-col">{body}</div> : null}
    </section>
  );
}

/** Inputs of a group header: the group plus the toggle state groupView chose. */
interface GroupHeaderProps {
  group: Group;
  projectDropInside?: boolean | undefined;
  expanded: boolean;
  toggleLocked: boolean;
  isEmpty: boolean;
  onToggleGroup: (key: string) => void;
  onNavigate: () => void;
  onMoveToRoot?: (() => void) | undefined;
}

/** Group header: collapse toggle with the name, roll-up counts, and "+" for projects. */
function GroupHeader({
  group,
  projectDropInside,
  expanded,
  toggleLocked,
  isEmpty,
  onToggleGroup,
  onNavigate,
  onMoveToRoot,
}: GroupHeaderProps) {
  const navigate = useBbNavigate();
  const name = projectName(group);
  return (
    <div
      data-drop-project-id={group.kind === "pinned" ? undefined : group.key}
      data-project-drop-inside={projectDropInside || undefined}
      className={cx(
        "group/header relative flex h-7 items-center rounded-md pr-1 pl-1 hover:bg-sidebar-accent/60 data-[drop-target=true]:ring-2 data-[drop-target=true]:ring-primary",
        "data-[project-drop-inside=true]:ring-2 data-[project-drop-inside=true]:ring-primary",
        HEADER_GAP,
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        draggable={group.kind === "project"}
        aria-disabled={toggleLocked || undefined}
        title={
          toggleLocked
            ? LOCKED_TOGGLE_TITLE
            : group.kind === "project"
              ? "Drag to nest under another project"
              : undefined
        }
        onClick={() => {
          if (!toggleLocked) onToggleGroup(group.key);
        }}
        className={cx(
          "flex min-w-0 flex-1 items-center gap-1 self-stretch rounded-md text-left aria-disabled:cursor-default",
          FOCUS_RING,
        )}
      >
        <Icon
          name={expanded ? "ChevronDown" : "ChevronRight"}
          fallback="ChevronRight"
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span
          className={cx(
            "truncate text-xs font-medium",
            isEmpty ? "text-muted-foreground/70" : "text-muted-foreground",
          )}
        >
          {name}
        </span>
      </button>
      {onMoveToRoot ? (
        <button
          type="button"
          title="Move project to top level"
          aria-label={`Move ${name} to top level`}
          onClick={onMoveToRoot}
          className="text-xs text-muted-foreground"
        >
          ↰
        </button>
      ) : null}
      <RollupChips counts={group.counts} />
      <DeleteProject group={group} name={name} />
      {group.kind === "project" ? (
        <button
          type="button"
          aria-label={newThreadLabel(name)}
          title={newThreadLabel(name)}
          onClick={() => {
            navigate.toCompose({ projectId: group.key, focusPrompt: true });
            onNavigate();
          }}
          className={cx(
            "flex h-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
            REVEAL_ON_INTENT.header,
            FOCUS_RING,
          )}
        >
          <Icon name="Plus" aria-hidden className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

function DeleteProject({ group, name }: { group: Group; name: string }) {
  const sdk = useSdk();
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      {group.kind === "project" ? (
        <button
          type="button"
          aria-label={`Delete project ${name}`}
          title={`Delete project ${name}`}
          disabled={deleting}
          onClick={async () => {
            if (
              !window.confirm(
                `Delete project "${name}" and all its threads? This cannot be undone.`,
              )
            )
              return;
            setDeleting(true);
            try {
              await sdk.projects.delete({ projectId: group.key });
            } catch (error) {
              window.alert(
                `Could not delete project: ${error instanceof Error ? error.message : String(error)}`,
              );
              setDeleting(false);
            }
          }}
          className={cx(
            "flex h-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent hover:text-destructive disabled:opacity-50",
            REVEAL_ON_INTENT.header,
            FOCUS_RING,
          )}
        >
          <Icon name="Trash2" aria-hidden className="size-3.5" />
        </button>
      ) : null}
    </>
  );
}

/** Colored counts next to a group name: what waits inside, even when collapsed. */
function RollupChips({ counts }: { counts: ReadonlyMap<StatusKind, number> }) {
  const shown = ROLLUP_KINDS.filter((kind) => (counts.get(kind) ?? 0) > 0);
  if (shown.length === 0) return null;
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {shown.map((kind) => (
        <span
          key={kind}
          title={`${STATUS_LABEL[kind]}: ${counts.get(kind)}`}
          className={cx(
            "inline-flex items-center gap-0.5 font-medium tabular-nums",
            META_TEXT,
            STATUS_TONE[kind],
          )}
        >
          <span
            aria-hidden
            className={cx(
              "size-1.5 rounded-full",
              // A ring for running work, a dot for the rest: the count still
              // reads apart from needs input without color.
              kind === "working" ? "border border-current" : "bg-current",
            )}
          />
          <span className="sr-only">{STATUS_LABEL[kind]}:</span>
          {counts.get(kind)}
        </span>
      ))}
    </span>
  );
}

/** A row outside the tree (filter results, a collapsed group's open thread). */
export function FlatThreadRow({ thread, rows }: { thread: Thread; rows: RowContext }) {
  return (
    <ThreadRow
      thread={thread}
      origin={resolveThreadOrigin(thread, rows.storedOrigins)}
      depth={0}
      activityAt={threadActivityAt(thread)}
      isActive={thread.id === rows.activeThreadId}
      hiddenThreads={NO_THREADS}
      childCount={0}
      isCollapsed={false}
      toggleLocked={false}
      onToggle={rows.onToggleThread}
      onNavigate={rows.onNavigate}
    />
  );
}

/** Every thread under a node, so a collapsed parent can show their states. */
function descendants(node: Node): Thread[] {
  return node.children.flatMap((child) => [child.thread, ...descendants(child)]);
}

/** One node and, unless collapsed, its sub-threads, indented one step per level. */
function ThreadTree({
  node,
  depth,
  rows,
  openAncestors,
}: {
  node: Node;
  depth: number;
  rows: RowContext;
  /** Ancestors of the open thread in this group; they stay expanded. */
  openAncestors: ReadonlySet<string>;
}) {
  const hasChildren = node.children.length > 0;
  const locked = hasChildren && openAncestors.has(node.thread.id);
  const collapsed = hasChildren && !locked && rows.collapsedThreads.has(node.thread.id);
  const hidden = useMemo(() => (collapsed ? descendants(node) : NO_THREADS), [collapsed, node]);
  return (
    <>
      <ThreadRow
        thread={node.thread}
        origin={resolveThreadOrigin(node.thread, rows.storedOrigins)}
        depth={depth}
        activityAt={node.activityAt}
        isActive={node.thread.id === rows.activeThreadId}
        hiddenThreads={hidden}
        childCount={node.children.length}
        isCollapsed={collapsed}
        toggleLocked={locked}
        onToggle={rows.onToggleThread}
        onNavigate={rows.onNavigate}
      />
      {collapsed
        ? null
        : node.children.map((child) => (
            <ThreadTree
              key={child.thread.id}
              node={child}
              depth={depth + 1}
              rows={rows}
              openAncestors={openAncestors}
            />
          ))}
    </>
  );
}

/** Builds the shared row context, stable across renders while inputs hold. */
export function useRowContext(
  activeThreadId: string | null,
  collapsedThreads: readonly string[],
  storedOrigins: OriginRecord,
  onToggleThread: (id: string) => void,
  onNavigate: () => void,
): RowContext {
  const collapsedSet = useMemo(() => new Set(collapsedThreads), [collapsedThreads]);
  return useMemo(
    () => ({
      activeThreadId,
      collapsedThreads: collapsedSet,
      storedOrigins,
      onToggleThread,
      onNavigate,
    }),
    [activeThreadId, collapsedSet, storedOrigins, onToggleThread, onNavigate],
  );
}
