// Creator-origin presentation tokens and tiny decorative icon rendered on
// non-user rows, the agent visibility toggle, and the legend so agent-spawned
// and automation threads stay recognizable in every list state.
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import type { StoredThreadOrigin } from "./origin.ts";
import { cx } from "./ui.ts";

/**
 * Theme-token tint, icon name, and restored icon ink per non-user thread
 * origin. Agent rows use a paler tint so background spawns do not brighten
 * above regular rows; resting icon dimming is applied by ThreadRow via
 * className so active, hovered, focused, menu-open, urgent, and legend states
 * render at full contrast.
 */
export const ORIGIN_STYLE: Readonly<
  Record<
    StoredThreadOrigin,
    { readonly tint: string; readonly icon: string; readonly tone: string }
  >
> = {
  agent: {
    tint: "bg-file-accent/3",
    icon: "Bot",
    tone: "text-file-accent",
  },
  automation: {
    tint: "bg-warning/12",
    icon: "Repeat",
    tone: "text-warning-text/80",
  },
};

/**
 * Small decorative theme-tinted icon naming a non-user thread's creator (Bot or Repeat).
 * Set toned=false when the icon should inherit a control's muted foreground (e.g. an off toggle).
 */
export function OriginGlyph({
  origin,
  toned = true,
  className: extraClassName = "",
}: {
  origin: StoredThreadOrigin;
  toned?: boolean;
  className?: string;
}) {
  const { icon, tone } = ORIGIN_STYLE[origin];
  return (
    <span
      aria-hidden
      className={cx(
        "pointer-events-none inline-flex shrink-0 items-center justify-center",
        toned && tone,
        extraClassName,
      )}
    >
      <Icon name={icon} aria-hidden className="size-3" />
    </span>
  );
}
