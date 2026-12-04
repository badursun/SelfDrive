# Kanban

![Kanban](../img/kanban.png)

## Columns

**Backlog** → **To do** → **In progress** → **In review** → **Done**, plus **Blocked**.

- The task the developer is working on shows in **solid yellow**.
- You can move cards by dragging them. The manager gets a note automatically.
- The `0/2` mark on a card shows how many of the acceptance criteria are complete, and `↻2` how many times the task was sent back
  from verification.

## Phases

Task titles start with the phase: `P01-T02 — …`. The line at the top of the board shows the phases:

- Green dots are finished phases, the blue dot is the current phase, faded ones are next.
- The ring around a dot shows how much of that phase is done.
- Clicking a dot filters the board to that phase.

The settings on the right:

- **WIP**: how many tasks the developer can work on at once (default 1).
- **Phase change**: when a phase is finished, the manager asks you (**ask me**) or moves on by itself (**automatic**).

## Task card

Click a card to open it:

![Task card](../img/task-card.jpg)

- The description and comments are on the left. You change the text with **Edit**.
- On the right are the status, priority, **Progress** (acceptance criteria; click to check them off), the latest verification verdict
  and the task's history.
- **Send to developer** gives the task straight to the developer.

Acceptance criteria are the `- [ ] item` lines in the description.

## History

The **HISTORY** tab at the bottom shows, hour by hour, which task went where since the time you choose. The **Report** button
produces a one-page summary of the same range. When you come back after being away for a while, a "See what happened while you
were away" banner appears at the top.

Next: [Auditor](06-denetci.md)
