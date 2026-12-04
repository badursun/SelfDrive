# Screen layout

![Main screen](../img/main.jpg)

| Area | What's there |
|---|---|
| Left | Projects, usage (Claude / Codex), system (CPU, memory, disk). Click a header to collapse it. |
| Top bar | Start/close, pause, project path, planning, three pills (**Driving**, **Rhythm**, **Protection**), alerts |
| Middle | The **Manager** (chat) on the left, the **Developer** (terminal) on the right. Colors: manager purple, developer orange, auditor cyan. |
| Bottom | Kanban, history, comms, subagents, processes, feed, triggers |
| Right sidebar | Auditor, verification, skills, documents, checkpoints; the Watchdog at the very bottom |

## Agent header

Click the role label to choose the tool (Claude Code, Codex…), the model and the **permission** level. The permission options
are the tool's own options:

| Tool | Options (from asking the most to never asking) |
|---|---|
| Claude Code | Ask every time · Accept edits · Plan only · Auto (classifier) · Bypass permissions |
| Codex | Read only (ask) · Workspace write, ask when needed · Workspace write, never ask · Bypass approvals and sandbox |

The **Bypass** options don't ask about anything; use them only on code you trust. While one is selected, the agent header warns
you with a red border. For the auditor, a read-only option is enough.

The other buttons in the header: stop the turn, compact context, restart, close, sessions, new session.

## Message box

- **Enter** sends, **Shift+Enter** adds a new line.
- When the box is empty, **↑** brings back the messages you sent last.
- If the agent is busy, your message is queued and delivered when its turn ends.

## Approvals

When an agent asks for permission or waits for a decision from you, the edge of the screen flashes, an alert window opens and
(if you allowed it) a desktop notification arrives. If you put the alert off with "Later", the bell in the toolbar opens it again.

## The pills in the top bar

Related settings live together in a single pill. The icons show each setting's state by color (colored when on, faded when off);
hovering (tapping on a phone) opens each setting's name, a short description and its switch.

| Pill | Contents |
|---|---|
| **Driving** | Autopilot (compass), Full-auto (lightning bolt) |
| **Rhythm** | Heartbeat (heart; the number in the corner is minutes), Triggers (calendar; the number in the corner is how many), "Wake now" |
| **Protection** | Fuse (shield; turns yellow as it nears its limit), Watchdog (eye; its color is the Watchdog's state) |

## For me

The **bell** at the bottom of the left sidebar shows the total of everything waiting for you on all machines. Clicking it opens a
window grouped by machine: questions from agents (answered directly if they have options), projects paused because of a limit or
memory (**Resume**), blocked tasks and agent tools that aren't signed in (**Sign in**). **Open** brings that project to the screen;
if it's on another machine, the screen switches to that machine.

Next: [Kanban](05-kanban.md)

## On a phone and narrow screens

If the screen is narrower than 860 pixels, the layout changes:

- **Tabs in the middle:** Manager · Developer · Auditor (if on) · Kanban. The dot on each tab shows that agent's state.
- **Agent header:** The tool name (red dot = runs without asking for approval), how full the context is, and a single main button (**Stop** if it's running, **Start** if it's off). The other actions (compact, restart, close, sessions, model and permissions) are in the **⋯** menu. The line below it says what the agent is doing; tap it to see all of it.
- **Kanban:** Columns are shown one at a time; pick a column from the chips at the top. On first open, the first column with work in it comes up.
- **Left sidebar:** The folder icon opens the Projects · Usage · System drawer; it closes when you pick a project.
- **Right sidebar:** Short names are written under the icons. Panels open over the content; **‹ Back** closes them.
- **Toolbar:** Two rows; what each button does is written under it. Rarely used ones are in the **More** menu.
