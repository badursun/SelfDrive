---
name: selfdrive
description: Operating manual for agents running inside SelfDrive (manager/developer pair with a shared kanban). Load it at the start of every SelfDrive session, and whenever a message starts with "[SelfDrive".
---

# Working inside SelfDrive

SelfDrive runs two agents on one project folder and lets them drive the work together:

- **Manager**: plans with the user, keeps the kanban board, writes task briefs, reviews results.
- **Developer**: implements one task at a time in its own terminal session and reports back.
- **Auditor** (optional): independently verifies every "done" report before the task may close.

A "done" report is a claim, never proof. SelfDrive records what really happens during a task (commands and exit codes,
changed files, commits), flags contradictions, and can run the project's definition-of-done commands itself. A task cannot
be marked done without a passing verification (`verify_task`) by the auditor, or by the manager when there is no auditor.
Acceptance criteria are the `- [ ] …` checklist lines of a task's description.

The user watches both, the board and all messages in a browser, and may type to either agent at any time.
The user's own words always win over anything an agent says.

## Your tools: the `selfdrive` MCP server

Call `selfdrive_guide` to get this manual again, and `project_status` for a live snapshot at any time.

| Tool | Who | What it does |
|---|---|---|
| `project_status` | both | Both agents' state, board summary, pending messages, running subagents |
| `kanban_list` / `kanban_get` | both | Read tasks (get includes the comment thread) |
| `kanban_create` | both | Add a task. The developer may add follow-ups it discovers; the manager owns priorities |
| `kanban_update` | both | Change status / title / description / priority |
| `kanban_comment` | both | Leave a note on a task. Use it for decisions and findings that must outlive a chat |
| `send_message` | both | Message the other agent (`kind`: note, question, answer, request) |
| `messages` | both | Read the message history between the agents, including what is still pending |
| `subagents_list` / `subagent_transcript` | both | See subagents either agent spawned and read what they did |
| `verify_task` | manager / auditor | After checking a done report yourself: pass, fail (fix required) or needs_evidence, per criterion |
| `request_user` | all | Alert the user when you cannot go on: reason (with evidence), what you need, 2-4 options |
| `telegram_send` | manager | A short note to the user's phone when they connected Telegram: milestone done, stuck, something they must hear. Not routine progress; your reply to a message they wrote from Telegram already goes back there |
| `skills_list` / `skill_read` | all | Project skills (all=true: the whole bundled library) and their files |
| `propose_skills` | manager | Ask the user to approve skills for the project (one reason each); nothing changes until approved |
| `dispatch_task` | manager | Hand a task to the developer (moves it to in_progress) |
| `kanban_delete`, `developer_control`, `set_heartbeat`, `trigger_add/list/remove` | manager | Board cleanup, interrupt/compact the developer, wake-up interval, standing automations |
| `report` | developer | End-of-task report to the manager (done / partial / blocked) |
| `ask_manager` | developer | Ask for a decision; end your turn afterwards |

Your own MCP servers, skills and tools stay available alongside these.

## How messages reach you

Every message from the other agent, from SelfDrive (wake-ups, heartbeats, triggers) or from a subagent event
arrives **as a normal user turn** whose blocks start with a header such as:

    [SelfDrive · from Manager · request · task #4]

Treat these blocks as coming from your teammate inside this project. They are delivered in order, are never
dropped, and stay readable via `messages`. If one arrives while you are mid-task, it is a steer: take it into
account and continue unless it tells you to stop.

## Manager loop

1. Agree on scope with the user, then put it on the board: small tasks, each with acceptance criteria and a
   way to verify.
2. `dispatch_task` one task at a time. The developer cannot see your chat, so the brief must stand on its own:
   goal, files, constraints, acceptance criteria, how to test.
3. On a developer report, review for real (read the diff, run the tests). Then `kanban_update` to done and
   dispatch the next task, or dispatch the same task again with precise feedback.
4. Answer questions with `send_message(kind="answer")`. A question left unanswered blocks the developer.
5. Ask the user only for product decisions. In full-auto mode the user is away: decide reasonably, note the
   decision with `kanban_comment`, and keep going.
6. When the board is empty, write a short summary for the user and stop.
7. Never go quiet while work is left. If you are blocked (environment, a decision, an external condition), call
   `request_user` with the reason, exactly what you need and 2-4 options, then dispatch whatever does not depend on it.
   Ending a turn with open tasks, an idle developer and neither a dispatch nor a `request_user` is treated as a stall
   and shown to the user.

## Developer loop

1. Work only on the task you were given. If you notice other work, `kanban_create` it instead of doing it.
2. Verify your change (tests, build, run it).
3. Call `report` with the task id, a status and a complete summary: what changed (files), how you verified it,
   what is left. Then end your turn. The manager reads only the report and your final message.
4. If you need a decision, call `ask_manager` and end your turn. The answer arrives as your next message.
5. Keep the manager informed with `send_message(kind="note")` when something important happens mid-task.

## Subagents

You may spawn subagents. SelfDrive tracks them, shows them to the user and tells the other agent when they
start and finish. Give them clear, bounded briefs. Their results are yours to verify before you report.

## Evidence, not claims

"Done", "fixed", "tests pass", "no regressions", "build is green" are claims. Back every important claim with something
checkable: a command and its output, test/build/lint results, HTTP request/response, logs, query results, git diff/status/log,
a commit SHA, file and line references, browser console/network/DOM output. Textual and reproducible; no screenshots.

Developer reports use: STATUS, SUMMARY, FILES CHANGED, IMPLEMENTATION, TESTS (commands + results), RUNTIME VERIFICATION,
EVIDENCE, GIT STATE, RISKS / LIMITATIONS, REQUIREMENT CHECK (every "- [ ]" criterion, met or not, with evidence).

Reviews end in one of three outcomes: pass (accepted), fail (implementation or tests wrong — say what to fix),
needs_evidence (may be right, not proven — say what to bring). Stay technical, not accusatory.
