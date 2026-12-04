# While you're away: full-auto, pausing, Watchdog

## Full-auto

The **lightning bolt icon** in the toolbar. While it's on:

- Permission requests are approved automatically.
- If the agents sit idle while the board has work, the manager gets a nudge.
- When a phase is finished, you're asked or it moves to the next phase, depending on the setting.

These settings are in the **Driving**, **Rhythm** and **Protection** pills in the top bar; hover over them to open them.
**Autopilot** (compass icon) is the agents waking each other up on their own; when it's off, only you drive them.
**Heartbeat** wakes the manager at set intervals. The **Fuse** limits how many automatic wake-ups can happen without you
writing anything; when it's reached, autopilot turns off and you're asked. For overnight work, raise the limit or set it to 0 (unlimited).

## Pause

The **pause** button in the toolbar:

- Running agents bring their current step to a safe point and stop. They aren't closed.
- While paused, messages between agents, wake-ups and the heartbeat are held. What you write is still delivered.
- With **Resume** they pick up where they left off.

While paused, the project address bar splits in two and the status and a **Resume** button appear on the right.

## Watchdog

The character at the very bottom of the right sidebar. Every 20 seconds it looks at:

- **Long-running commands**: at 20 minutes it asks the agent whether it's stuck, at 45 minutes it asks you, and in full-auto it
  cuts the turn at 90 minutes.
- **Memory**: if pressure is critical it pauses the projects, and resumes them when it's back to normal.
- **Usage limits** and **decisions waiting on you**.

![Watchdog](../img/bekci.png)

## Morning report

Every day at the time you set (default 08:00), a one-page report is prepared for the projects that had activity that day: what
was done, what was sent back, what's blocked, decisions expected from you, events, commits and phase progress.

## Safe restart

**Settings → System → Safe restart** (or the menu bar app): the projects are paused, SelfDrive restarts, and the agents open
with the same sessions and continue where they left off.

## Checkpoints

The **Checkpoints** panel in the right sidebar keeps the git record of every finished task: commits, changed lines, and a warning
about uncommitted changes. **Revert** reverts the task's commits with `git revert`; history isn't deleted.

Next: [Skills and documents](08-skill-ve-belgeler.md)
