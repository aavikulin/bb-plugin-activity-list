Keep active projects and threads at the top of bb's sidebar with live
theme-colored status cues, group state roll-ups, status filters, and an
optional toggle for agent-spawned threads.

## What you get

- **Activity-first sorting:** Projects and threads reorder live by latest
  activity, newest first. A busy sub-thread lifts its parent, and empty
  projects stay at the bottom.
- **Theme-tokenized status cues:** Distinct glyphs and accents for threads that
  need input, fail, run, queue, run background work, have unread results, hold
  a draft, or sit idle, derived strictly from the active bb theme.
- **Creator cues and agent toggle:** Automation rows show a subtle `Repeat`
  indicator, and agent-spawned threads stay tucked behind a right-aligned `Bot`
  toggle chip with a live count until you choose to reveal them.
- **Roll-ups and filter chips:** Group headers summarize child states even when
  collapsed, and top filter chips narrow the list to one state alongside a `?`
  legend.

## How it works

Replaces the sidebar thread list through bb's `experimental_threadList` slot
while keeping bb's native thread menus, rename dialog, keyboard shortcuts, and
split drag. A passive `message.dispatch` hook records non-user thread origins
in plugin KV storage, and a bounded one-time read-only scan of
`<dataDir>/thread-storage/*/started-threads.txt` imports pre-existing agent
spawns so creator cues persist across reloads.

## Requirements and limits

- bb `0.50` or later.
- Select **Activity list** under **Settings -> Appearance -> Sidebar thread
  list** (or run `bb plugin disable activity-list` to return to bb's built-in
  list).
- Groups threads by project only; collapse, filter, and agent-toggle choices
  are stored per browser in local storage.
