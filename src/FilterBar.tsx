// Status chips above the list, the right-aligned agent visibility toggle, and
// the glyph legend behind its "?" chip. Status chips jump to one state without
// scanning; the agent toggle reveals or hides agent-spawned threads on demand;
// the legend teaches the colors and origin cues in place.
import {
  experimental_Icon as Icon,
  experimental_useSidebarNavigation as useSidebarNavigation,
} from "@get-bb/plugin-sdk/app";
import { type ReactNode, useState } from "react";
import {
  ROLLUP_KINDS,
  STATUS_LABEL,
  STATUS_PRIORITY,
  type StatusFilter,
  type StatusKind,
} from "./model.ts";
import { ORIGIN_STYLE, OriginGlyph } from "./OriginGlyph.tsx";
import { ORIGIN_LABEL, STORED_ORIGIN_KINDS } from "./origin.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { cx, FOCUS_RING } from "./ui.ts";

/**
 * Accessible name (invariant across pressed states per WAI-ARIA toggle button
 * guidance) and sighted tooltip for the right-aligned agent visibility toggle.
 */
function agentToggleCopy(
  showAgentThreads: boolean,
  agentCount: number,
): { label: string; title: string } {
  const action = showAgentThreads ? "Hide" : "Show";
  if (agentCount <= 0) {
    return { label: "Show agent threads", title: `${action} agent threads` };
  }
  const state = showAgentThreads ? "shown" : "hidden";
  return {
    label: `Show agent threads (${agentCount})`,
    title: `${action} agent threads (${agentCount} ${state})`,
  };
}

/** Status chips that narrow the list to one state, agent visibility toggle, and glyph legend. */
export function FilterBar({
  activity,
  onToggleActivity,
  hosts,
  hostId,
  onHostChange,
  counts,
  filter,
  onFilterChange,
  showAgentThreads,
  agentCount,
  onShowAgentThreadsChange,
}: {
  activity: boolean;
  onToggleActivity: () => void;
  hosts: readonly (readonly [string, string])[];
  hostId: string | null;
  onHostChange: (id: string | null) => void;
  counts: ReadonlyMap<StatusKind, number>;
  filter: StatusFilter;
  onFilterChange: (filter: StatusFilter) => void;
  showAgentThreads: boolean;
  agentCount: number;
  onShowAgentThreadsChange: (show: boolean) => void;
}) {
  const [showLegend, setShowLegend] = useState(false);
  const navigation = useSidebarNavigation();
  const search = navigation.items.find((item) => item.action.kind === "search-threads");
  const agentToggle = agentToggleCopy(showAgentThreads, agentCount);
  return (
    <>
      <HostFilter hosts={hosts} hostId={hostId} onHostChange={onHostChange} />
      {/* A plain group of toggle buttons, each its own Tab stop; a toolbar
          role would promise arrow-key focus this bar does not have. */}
      <fieldset
        aria-label="Filter threads"
        className="m-0 flex min-w-0 flex-wrap items-center gap-1 border-0 px-1 pt-1 pb-1"
      >
        <FilterChip
          active={filter === "all"}
          onClick={() => onFilterChange("all")}
          label="All threads"
        >
          All
        </FilterChip>
        <StatusFilters counts={counts} filter={filter} onFilterChange={onFilterChange} />
        {/* Right-aligned orthogonal controls stay separate from mutually-exclusive status chips. */}
        <span className="ml-auto inline-flex shrink-0 items-center gap-1">
          <FilterChip
            active={activity}
            onClick={onToggleActivity}
            label="Activity list"
            title={activity ? "Return to projects" : "Activity list"}
          >
            <svg
              aria-hidden="true"
              className="size-3.5"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M3 6h18 M7 12h10 M10 18h4" />
            </svg>
          </FilterChip>
          <button
            type="button"
            aria-label="Search threads"
            title="Search threads"
            disabled={!search || search.isDisabled}
            onClick={() => search && navigation.actions.activate(search.id, { target: "current" })}
            className={cx(
              "inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
              FOCUS_RING,
            )}
          >
            <Icon name="Search" aria-hidden className="size-3.5" />
          </button>
          <FilterChip
            active={showAgentThreads}
            onClick={() => onShowAgentThreadsChange(!showAgentThreads)}
            label={agentToggle.label}
            title={agentToggle.title}
          >
            <OriginGlyph origin="agent" toned={showAgentThreads} />
            {agentCount > 0 ? <span className="tabular-nums">{agentCount}</span> : null}
          </FilterChip>
          <button
            type="button"
            aria-expanded={showLegend}
            aria-label="What the status and origin cues mean"
            title="What the status and origin cues mean"
            onClick={() => setShowLegend((open) => !open)}
            className={cx(
              "inline-flex size-6 items-center justify-center rounded-full text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground aria-expanded:bg-sidebar-accent",
              FOCUS_RING,
            )}
          >
            ?
          </button>
        </span>
      </fieldset>
      {showLegend ? <StatusLegend /> : null}
    </>
  );
}

function StatusFilters({
  counts,
  filter,
  onFilterChange,
}: {
  counts: ReadonlyMap<StatusKind, number>;
  filter: StatusFilter;
  onFilterChange: (filter: StatusFilter) => void;
}) {
  const present = ROLLUP_KINDS.filter((kind) => (counts.get(kind) ?? 0) > 0 || kind === filter);
  return (
    <>
      {present.map((kind) => (
        <FilterChip
          key={kind}
          active={filter === kind}
          onClick={() => onFilterChange(filter === kind ? "all" : kind)}
          label={`${STATUS_LABEL[kind]}: ${counts.get(kind) ?? 0}`}
        >
          <StatusGlyph kind={kind} className="scale-90" />
          <span className="tabular-nums">{counts.get(kind) ?? 0}</span>
        </FilterChip>
      ))}
    </>
  );
}

function HostFilter({
  hosts,
  hostId,
  onHostChange,
}: {
  hosts: readonly (readonly [string, string])[];
  hostId: string | null;
  onHostChange: (id: string | null) => void;
}) {
  return hosts.length > 0 ? (
    <fieldset
      aria-label="Filter by machine"
      className="m-0 flex min-w-0 flex-wrap items-center gap-1 border-0 px-1 pt-1"
    >
      <FilterChip active={hostId === null} onClick={() => onHostChange(null)} label="All machines">
        All
      </FilterChip>
      {hosts.map(([id, name]) => (
        <FilterChip
          key={id}
          active={hostId === id}
          onClick={() => onHostChange(id)}
          label={`Machine: ${name}`}
        >
          {name.endsWith(".hosted-by.u1host.com")
            ? name.slice(0, -".hosted-by.u1host.com".length)
            : name}
        </FilterChip>
      ))}
    </fieldset>
  ) : null;
}

function FilterChip({
  active,
  onClick,
  label,
  title = label,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      title={title}
      onClick={onClick}
      className={cx(
        "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs",
        FOCUS_RING,
        active
          ? "border-sidebar-foreground/30 bg-sidebar-accent text-sidebar-accent-foreground"
          : "border-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** Key to every glyph and non-user row tint, in attention order. */
function StatusLegend() {
  return (
    <div className="mx-1 mb-1 rounded-md border border-sidebar-border px-2 py-1.5 text-xs text-muted-foreground">
      <ul aria-label="Status colors" className="grid grid-cols-2 gap-x-2 gap-y-1">
        {STATUS_PRIORITY.map((kind) => (
          <li key={kind} className="flex items-center gap-1.5">
            <StatusGlyph kind={kind} />
            <span className="truncate">{STATUS_LABEL[kind]}</span>
          </li>
        ))}
      </ul>
      <ul
        aria-label="Thread origins"
        className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1 border-t border-sidebar-border pt-1.5"
      >
        {STORED_ORIGIN_KINDS.map((kind) => (
          <li key={kind} className="flex items-center gap-1.5">
            <span
              className={cx(
                "inline-flex size-4 shrink-0 items-center justify-center rounded border border-sidebar-border",
                ORIGIN_STYLE[kind].tint,
              )}
            >
              <OriginGlyph origin={kind} />
            </span>
            <span className="truncate">{ORIGIN_LABEL[kind]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
