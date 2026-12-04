# Feature guide

For each feature, briefly: what it does, where to find it, how to use it.

## Agents working together

### Autopilot
- **What it does:** The agents wake each other up on their own. When the developer reports, the manager wakes up, reviews it and
  hands out the next piece of work.
- **Where:** The compass icon in the toolbar.
- **When it's off:** Messages between agents wait in a queue; you get the manager going by writing to it or with **Wake**.

If you tell the manager "stop" or "let's take a break", it **pauses** the project itself (`project_pause`): the agents finish their
steps at a safe point and stop; if you give it a duration, it resumes on its own when that time is up.

### Heartbeat
- **What it does:** Wakes the manager at set intervals; it checks the board and moves things along if something is stuck.
- **Where:** The heart icon in the toolbar (e.g. `10m`). 5, 10, 15, 30, 60 minutes or off.
- **When it runs:** Only while autopilot is on and the manager is running and idle. It doesn't start an agent that's off by itself.

### Fuse
- **What it does:** Limits how many automatic wake-ups can happen without you writing anything. It keeps the agents from going into
  an endless loop and using up your subscription.
- **Where:** At the bottom of the window that opens when you click the heart icon.
- **When it's reached:** Autopilot turns off and an alert window opens: **Resume** (the counter is reset), **Remove the limit and resume**
  or **Keep it stopped**.
- **For overnight:** Raise the limit or set it to 0 (unlimited); the Watchdog and limit tracking catch long loops separately.

### Full-auto
- **What it does:** Keeps going until the board is finished while you're away.
- **Where:** The lightning bolt icon in the toolbar.
- **What changes:** Permission requests are approved automatically; if both agents sit idle while the board has work, the manager
  gets a nudge; when a phase is finished, you're asked or it moves to the next phase depending on the **Phase change** setting; if
  three nudges make no progress, you're asked.

### Triggers
- **What they do:** Rules like "when this happens, tell this agent that".
- **Where:** The **TRIGGERS** tab in the bottom panel.
- **Events:** When the developer finishes a turn, reports, or asks a question; when the manager finishes a turn; when a task's status
  changes; on every heartbeat; when the context is compacted.
- **Example:** "When the developer reports, to the manager: `Check the report, ask for the test output`".
- With an optional match (regex) it only runs on certain text. It only runs while autopilot is on. The manager can add its own
  rules too.

### Messages between agents
- **What they do:** The correspondence between the manager and the developer: task, question, answer, note.
- **Where:** The **COMMS** tab in the bottom panel.
- **Note (btw):** Side information passed along without stopping the work. If the agent is busy, it's added to its turn; if it's idle,
  it's read on the next turn.
- You can write to an agent from the chat box too. Your message is queued for a busy agent.

### Subagents
- **What it does:** Lets you see the helper agents the agents start themselves.
- **Where:** The **SUBAGENTS** tab. The running ones, what they're doing and their conversation records are shown.

### Processes
- **What it does:** Lets you see the shell commands, servers and open ports the agents started.
- **Where:** The **PROCESSES** tab. You can stop a stuck process from here.

### Backup agents and choosing a model

Each role (manager, developer, auditor) can have a **main agent** and up to **4 backups** in order; each link is a tool
(Claude Code, Codex, opencode…), a model, a thinking level and a permission mode. Click the name in the agent header → the **agent
and backups** window.

- **Temporary error** (provider overloaded, 5xx, connection dropped): the same agent is retried at 30 s, 2 min and 5 min intervals.
  The header shows **attempt 1/3**.
- **If the attempts run out, the limit is reached or the sign-in drops:** it moves to the next backup. The header shows **backup 2/5**.
  The backup gets a **handover note**: why it's taking over, what it was last asked, the open task, the previous agent's last message
  and the changes in git. That way it doesn't start the work over.
- **When the task is done** it returns to the main agent (if the main agent's limit is still reached, the backup carries on).
- If there are no backups left, it works as before: on a limit the project pauses until the reset time; on other errors a note is
  left in the chat.

The **Choose model** button opens a table: context window, reasoning, list price per 1M tokens (models.dev), release date, the
number of limit hits SelfDrive has seen on that model in the last 7 days, and the billing type (**subscription** or **API**). Click a
column header to sort; there's a search and a "subscription only" filter. Since subscriptions don't publish per-model limits, the
"Limit 7d" column is SelfDrive's own observation.

## Planning and the board

### Planning
Plans a project that starts from scratch before any code is written. Details: [First project](03-ilk-proje.md).

### WIP limit and phases
- **WIP:** How many tasks the developer can work on at once (default 1). The manager can't send a new one before a task is
  finished.
- **Phases:** The `P01`, `P02`… in the task title. Progress shows on the line at the top of the board; when a phase is finished, the
  manager asks you.
- **Send-back counter:** A task sent back from verification three times is asked to be split up.

### Done checks
- **What they do:** Commands SelfDrive runs itself when a task is called "done" (e.g. `pnpm test`, `make ci`). Their results are used
  as evidence in verification.
- **Where:** At the top of the **Verification** panel in the right sidebar (visible while the auditor is on). One command per line.

### History and report
- **HISTORY** tab: every task movement since the time you choose.
- **Report:** A one-page summary of that range. It's also prepared automatically every morning (Settings → Morning report).

### Checkpoints
The git record of every finished task and one-click revert. In the right sidebar, the icon above the Watchdog.

## Skills

- **What they do:** Instruction packages that teach the agents how to do particular kinds of work: test-driven development, security
  review, concurrency, planning…
- **Where:** **Skills** in the right sidebar. Turned on and off per project.
- **Usage rules:** Click a skill → **Usage rules**: which role, when, whether it's required, priority. The agent must use the required
  ones on every suitable piece of work and mention them in its report.

### The manager choosing skills
1. While planning the project, or when you ask, the manager suggests skills that suit the project, with reasons.
2. An approval window opens on screen: which skill, and why.
3. If you choose **Approve**, it's turned on; the agents start using it once they finish their turns. If you choose **Reject**, the manager
   won't repeat the same suggestion.

You can also write to the manager directly: "suggest skills that suit this project".

### Adding your own skill
**+** in the Skills panel: from a GitHub link, from your computer (a folder or a `SKILL.md`) or by writing it from scratch. A security
scan runs before it's added; the license, scripts and links are shown.

## Documents

The documents the agents should read (including the ones planning wrote). **Documents** in the right sidebar. Details:
[Skills and documents](08-skill-ve-belgeler.md).

## Monitoring and safety net

| Feature | What it does | Where |
|---|---|---|
| Usage | Claude / Codex 5-hour and weekly usage, session expiry | Left panel |
| System | CPU, memory, disk, agents' load, last 30 minutes | Left panel |
| Watchdog | Stuck commands, memory, limits, pending decisions | Very bottom of the right sidebar |
| Pause | Stop the agents at a safe point, then resume | Toolbar |
| Safe restart | Continue where it left off after an update | Settings → System |
| Alerts | When an agent is waiting for something from you | The bell in the toolbar; for all machines, the bell at the bottom left (For me) |
| Notifications and effects | Screen flash, sound, desktop notification | Settings |

Next: [Machines](11-makineler.md)
