// One thread row. It keeps bb's row anatomy (glyph, provider icon, title,
// hover menu) and host behavior by rendering bb's own pieces: the thread menu
// and right-click menu, the title with mention chips, split drag, and the
// shortcut data attributes bb's keyboard navigation looks up.
import {
  experimental_Icon as Icon,
  type PluginSidebarThread,
  type PluginThreadActionTarget,
  experimental_ProviderIcon as ProviderIcon,
  experimental_resolveThreadStatus as resolveThreadStatus,
  experimental_ThreadActionsContextMenu as ThreadActionsContextMenu,
  experimental_ThreadActionsMenu as ThreadActionsMenu,
  ThreadTitle,
  useSdk,
  useSidebarThreadDraft,
  useSidebarThreadRowStatus,
  useSidebarThreadShortcut,
  experimental_useSidebarThreadSplit as useSidebarThreadSplit,
} from "@get-bb/plugin-sdk/app";
import { memo, useMemo, useState } from "react";
import { useNow } from "./clock.ts";
import {
  formatAge,
  isUrgentStatus,
  type RowProminence,
  rowProminence,
  rowState,
  type UrgentStatusKind,
} from "./model.ts";
import { ORIGIN_STYLE, OriginGlyph } from "./OriginGlyph.tsx";
import { ORIGIN_LABEL, type ThreadOrigin } from "./origin.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { cx, FOCUS_RING, KEYCAP_TEXT, META_TEXT, REVEAL_ON_INTENT, ROW_GAP } from "./ui.ts";

/** Horizontal step per nesting level, as bb indents sub-threads. */
const INDENT_PX = 12;
/** Left padding of a root row, so glyphs line up under group header text. */
const ROW_BASE_PADDING_PX = 8;

/**
 * Row tint and side bar for states that block on the user, so they stand out
 * even when the glyph is small. Theme tokens only, like the glyphs.
 */
const STATUS_ACCENT: Readonly<Record<UrgentStatusKind, { row: string; bar: string }>> = {
  "needs-input": { row: "bg-attention/10", bar: "bg-attention" },
  error: { row: "bg-destructive/10", bar: "bg-destructive" },
};

/**
 * Foreground and icon classes per row prominence tier. Every dimmed value is
 * uncompounded so titles clear WCAG 2.1 AA (4.5:1) and non-idle status,
 * origin, and monochrome provider icons clear 3.0:1 across light, dark, and
 * touch viewports while resting agent rows recede behind regular rows.
 */
const ROW_PROMINENCE: Readonly<
  Record<
    RowProminence,
    {
      readonly status: string;
      readonly provider: string;
      readonly title: string;
      readonly origin: string;
    }
  >
> = {
  prominent: {
    status: "",
    provider: "opacity-70",
    title: "font-medium text-sidebar-foreground",
    origin: "",
  },
  normal: {
    status: "",
    provider: "opacity-70",
    title: "text-sidebar-foreground/80",
    origin: "",
  },
  dimmed: {
    status: "opacity-75 group-hover/row:opacity-100 group-focus-within/row:opacity-100",
    provider: "opacity-55 group-hover/row:opacity-70 group-focus-within/row:opacity-70",
    title:
      "text-sidebar-foreground/70 group-hover/row:text-sidebar-foreground/80 group-focus-within/row:text-sidebar-foreground/80",
    origin: "opacity-80 group-hover/row:opacity-100 group-focus-within/row:opacity-100",
  },
};

/** Key cap for the row's jump shortcut, styled as bb's own sidebar shows it. */
const KEYCAP_CLASS = cx(
  "pointer-events-none shrink-0 rounded border border-sidebar-border px-1 text-muted-foreground",
  KEYCAP_TEXT,
);

/** Shared empty list, so rows without hidden children keep a stable prop. */
export const NO_THREADS: readonly PluginSidebarThread[] = [];

/** The fields bb's thread menu needs, taken from the live sidebar thread. */
function toActionTarget(thread: PluginSidebarThread): PluginThreadActionTarget {
  return {
    id: thread.id,
    projectId: thread.projectId,
    parentThreadId: thread.parentThreadId,
    parentNotifications: thread.parentNotifications,
    archivedAt: thread.archivedAt,
    pinnedAt: thread.pinnedAt,
    sectionId: thread.sectionId,
    isUnread: thread.isUnread,
    status: thread.status,
    environment: thread.environment?.id
      ? { id: thread.environment.id, path: thread.environment.path }
      : null,
  };
}

export interface ThreadRowProps {
  thread: PluginSidebarThread;
  /** Who opened the thread; non-user rows get a subtle resting tint. */
  origin: ThreadOrigin;
  depth: number;
  /** Activity time the age label shows; a parent's includes its subtree. */
  activityAt: number;
  isActive: boolean;
  /** Collapsed sub-threads; their attention and work show on this row. */
  hiddenThreads: readonly PluginSidebarThread[];
  childCount: number;
  isCollapsed: boolean;
  /**
   * The open thread sits under this row, so it stays expanded whatever the
   * saved state; the toggle says so instead of saving a choice with no effect.
   */
  toggleLocked: boolean;
  onToggle: (id: string) => void;
  onNavigate: () => void;
}

export const ThreadRow = memo(function ThreadRow({
  thread,
  origin,
  depth,
  activityAt,
  isActive,
  hiddenThreads,
  childCount,
  isCollapsed,
  toggleLocked,
  onToggle,
  onNavigate,
}: ThreadRowProps) {
  const { hasUnsubmittedDraft } = useSidebarThreadDraft(thread.id);
  const rowStatus = useSidebarThreadRowStatus(thread.id);
  const shortcut = useSidebarThreadShortcut(thread.id);
  const { splitProps } = useSidebarThreadSplit(thread.id);
  // bb's own resolver folds in drafts, collapsed children, and other plugins'
  // row statuses, so this row starts from what bb's row would show.
  const resolved = resolveThreadStatus({ thread, hiddenThreads, hasUnsubmittedDraft, rowStatus });
  const { kind, label } = rowState(resolved, thread);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const isMenuOpen = actionsMenuOpen || contextMenuOpen;
  // Another plugin's status replaces bb's glyph, so this list's tint would
  // disagree with what the row shows; the row stays plain then.
  const accent = !resolved.rowStatus && isUrgentStatus(kind) ? STATUS_ACCENT[kind] : undefined;
  const nonUserOrigin = origin === "user" ? null : origin;
  // Urgent status tints win over creator-origin tints; user rows stay plain.
  const rowBg = accent?.row ?? (nonUserOrigin ? ORIGIN_STYLE[nonUserOrigin].tint : undefined);
  const tone =
    ROW_PROMINENCE[
      rowProminence({
        origin,
        kind,
        rowStatusTone: resolved.rowStatus?.tone,
        isActive,
        isUnread: thread.isUnread,
        isMenuOpen,
      })
    ];
  const originSuffix = nonUserOrigin ? `, ${ORIGIN_LABEL[nonUserOrigin]}` : "";
  const target = useMemo(() => toActionTarget(thread), [thread]);
  return (
    <ThreadActionsContextMenu thread={target} onOpenChange={setContextMenuOpen}>
      <div
        data-drag-thread-id={thread.id}
        data-active={isActive || undefined}
        data-origin={nonUserOrigin ?? undefined}
        className={cx(
          "group/row relative flex h-7 items-center rounded-md pr-1 text-sm",
          ROW_GAP,
          "hover:bg-sidebar-accent data-[active]:bg-sidebar-accent data-[active]:text-sidebar-accent-foreground",
          rowBg,
        )}
        style={{ paddingLeft: ROW_BASE_PADDING_PX + depth * INDENT_PX }}
      >
        {accent ? (
          <span
            aria-hidden
            className={cx("absolute top-1 bottom-1 left-0 w-0.5 rounded-full", accent.bar)}
          />
        ) : null}
        <RowLink
          thread={thread}
          label={`${label}${originSuffix}`}
          isActive={isActive}
          shortcut={shortcut}
          splitProps={splitProps}
          onNavigate={onNavigate}
        />
        <RowIdentity thread={thread} kind={kind} resolved={resolved} tone={tone} />
        <ChildToggle
          thread={thread}
          childCount={childCount}
          isCollapsed={isCollapsed}
          toggleLocked={toggleLocked}
          onToggle={onToggle}
        />
        {nonUserOrigin ? <OriginGlyph origin={nonUserOrigin} className={tone.origin} /> : null}
        <NotificationButton thread={thread} />
        {shortcut ? (
          <kbd className={KEYCAP_CLASS}>{shortcut.label}</kbd>
        ) : (
          <Age activityAt={activityAt} />
        )}
        <RowActions thread={thread} target={target} onOpenChange={setActionsMenuOpen} />
      </div>
    </ThreadActionsContextMenu>
  );
});

function RowLink({
  thread,
  label,
  isActive,
  shortcut,
  splitProps,
  onNavigate,
}: {
  thread: PluginSidebarThread;
  label: string;
  isActive: boolean;
  shortcut: ReturnType<typeof useSidebarThreadShortcut>;
  splitProps: ReturnType<typeof useSidebarThreadSplit>["splitProps"];
  onNavigate: () => void;
}) {
  return (
    <>
      {/* The anchor covers the row so a click anywhere opens the thread;
            the controls after it sit above it (relative) and keep their own
            clicks. bb routes a plain click on href in place. */}
      <a
        href={thread.href}
        draggable={false}
        data-sidebar-thread-shortcut-target=""
        data-sidebar-thread-id={thread.id}
        aria-label={`${thread.displayTitle}, ${label}`}
        aria-current={isActive ? "page" : undefined}
        aria-keyshortcuts={shortcut?.ariaKeyshortcuts}
        {...splitProps}
        onClick={() => onNavigate()}
        className={cx(
          "absolute inset-0 rounded-md data-[drop-target=true]:ring-2 data-[drop-target=true]:ring-primary",
          FOCUS_RING,
        )}
      />
    </>
  );
}

function RowIdentity({
  thread,
  kind,
  resolved,
  tone,
}: {
  thread: PluginSidebarThread;
  kind: ReturnType<typeof rowState>["kind"];
  resolved: ReturnType<typeof resolveThreadStatus>;
  tone: (typeof ROW_PROMINENCE)[RowProminence];
}) {
  return (
    <>
      <StatusGlyph
        kind={kind}
        indicator={resolved.indicator}
        rowStatus={resolved.rowStatus}
        decorative
        className={tone.status}
      />
      <ProviderIcon
        providerKind="agent"
        provider={{ id: thread.providerId }}
        aria-hidden
        className={cx("size-3.5 shrink-0", tone.provider)}
      />
      <span className={cx("pointer-events-none min-w-0 flex-1 truncate", tone.title)}>
        <ThreadTitle threadId={thread.id} />
      </span>
    </>
  );
}

function RowActions({
  thread,
  target,
  onOpenChange,
}: {
  thread: PluginSidebarThread;
  target: PluginThreadActionTarget;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <ThreadActionsMenu
      thread={target}
      align="start"
      onOpenChange={onOpenChange}
      trigger={(props) => (
        <button
          type="button"
          aria-label={`Actions for ${thread.displayTitle}`}
          {...props}
          className={cx(
            "relative flex h-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
            REVEAL_ON_INTENT.row,
            FOCUS_RING,
          )}
        >
          <Icon name="MoreHorizontal" fallback="Ellipsis" aria-hidden className="size-3.5" />
        </button>
      )}
    />
  );
}

function ChildToggle({
  thread,
  childCount,
  isCollapsed,
  toggleLocked,
  onToggle,
}: Pick<ThreadRowProps, "thread" | "childCount" | "isCollapsed" | "toggleLocked" | "onToggle">) {
  const childLabel = toggleLocked
    ? `${childCount} sub-threads, kept open: it contains the open thread`
    : `${isCollapsed ? "Show" : "Hide"} ${childCount} sub-threads`;
  return (
    <>
      {childCount > 0 ? (
        <button
          type="button"
          aria-expanded={!isCollapsed}
          aria-disabled={toggleLocked || undefined}
          aria-label={childLabel}
          title={childLabel}
          onClick={() => {
            if (!toggleLocked) onToggle(thread.id);
          }}
          className={cx(
            "relative flex h-5 shrink-0 items-center gap-0.5 rounded px-1 text-muted-foreground tabular-nums hover:bg-sidebar-accent hover:text-sidebar-foreground aria-disabled:cursor-default aria-disabled:opacity-60",
            META_TEXT,
            FOCUS_RING,
          )}
        >
          <Icon
            name={isCollapsed ? "ChevronRight" : "ChevronDown"}
            fallback="ChevronRight"
            aria-hidden
            className="size-3"
          />
          {childCount}
        </button>
      ) : null}
    </>
  );
}

function NotificationButton({ thread }: { thread: PluginSidebarThread }) {
  const sdk = useSdk();
  const [updatingNotifications, setUpdatingNotifications] = useState(false);
  const [notificationError, setNotificationError] = useState(false);
  const notificationLabel =
    thread.parentNotifications === "stuck"
      ? "Only when the thread is stuck"
      : thread.parentNotifications === "off"
        ? "Off"
        : "Automatic";
  return (
    <>
      {thread.parentThreadId ? (
        <button
          type="button"
          disabled={updatingNotifications}
          aria-label={`Parent notifications: ${notificationLabel}. Click to change`}
          title={
            notificationError
              ? "Could not update parent notifications; try again"
              : `Parent notifications: ${notificationLabel} (click to change)`
          }
          onClick={async () => {
            const next =
              thread.parentNotifications === "auto"
                ? "stuck"
                : thread.parentNotifications === "stuck"
                  ? "off"
                  : "auto";
            setUpdatingNotifications(true);
            setNotificationError(false);
            try {
              await sdk.threads.update({ threadId: thread.id, parentNotifications: next });
            } catch {
              setNotificationError(true);
            } finally {
              setUpdatingNotifications(false);
            }
          }}
          className={cx(
            "relative flex size-5 shrink-0 items-center justify-center rounded hover:bg-sidebar-accent disabled:opacity-50",
            thread.parentNotifications === "stuck" ? "text-warning-text" : "text-muted-foreground",
            FOCUS_RING,
          )}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            className="size-3"
          >
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
            {thread.parentNotifications === "stuck" ? <path d="M2 5 1 8m21-3 1 3" /> : null}
            {thread.parentNotifications === "off" ? <path d="M3 3 21 21" /> : null}
          </svg>
        </button>
      ) : null}
    </>
  );
}

/**
 * Relative age of the row's last activity. Only this label reads the shared
 * clock, so a tick re-renders text, not whole rows and their menus.
 */
function Age({ activityAt }: { activityAt: number }) {
  const now = useNow();
  return (
    <time
      dateTime={new Date(activityAt).toISOString()}
      title={new Date(activityAt).toLocaleString()}
      className={cx(
        "pointer-events-none shrink-0 text-muted-foreground tabular-nums group-focus-within/row:hidden group-hover/row:hidden",
        META_TEXT,
      )}
    >
      {formatAge(activityAt, now)}
    </time>
  );
}
