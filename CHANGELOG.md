# Changelog

## 0.2.10

- **New dialog design, one component for all:** every window (tasks, new project, agents, servers, Bekçi, updates,
  terminals, help, confirmations and the "needs you" prompts) now uses one shared modal in a quiet shadcn/ui style:
  flat surface, hairline border, a light primary button and outlined secondary ones. The title and the context line
  (project, machine) stay at the top and the buttons at the bottom; only the content scrolls. Four sizes, full screen
  on phones, and the colours follow the selected theme.
- **Safer to use:** a click outside never closes a window (nothing you typed is lost), Esc closes it (except where a
  terminal needs Esc), the focus goes to the first field and stays inside the window, Cmd/Ctrl+Enter saves tasks and
  documents, and screen readers announce the windows as dialogs.
- **Updating a paired machine works behind a strict Tailscale policy:** a paired machine now downloads a published
  release from GitHub instead of from this machine, so servers that may not open connections back (such as a
  `tag:server` that can reach nothing) update fine. This machine's own bundle is used only for an unpublished, newer build.

## 0.2.9

- **A wait loop no longer holds up the team:** when the developer has reported (or asked a question) and only a
  background command or monitor is left running (a "wait until tests finish" loop, a dev server), its turn ends right
  away and the manager gets the report. New work for an agent also ends a turn that only background commands keep
  open. The commands keep running. Before, a monitor could keep the turn open indefinitely.
- **Kanban checklists are ticked:** the auditor's per-criterion verdict is now written onto the task's "- [ ]" lines,
  so a finished task shows what was checked; a criterion judged not met stays open. Done tasks from before are ticked
  once from their recorded accepted verdicts at start (a list you ticked by hand is left alone).

## 0.2.8

- **"New version" banner:** SelfDrive looks for the latest release at start and every 6 hours (Settings > System,
  on by default). When a newer version is out, or a paired machine is behind, a blue scrolling banner appears at the
  top. "Remind me later" hides it for a day, "Skip this version" until the next one.
- **One-click update, without cutting work:** the updates window shows the release notes and updates this machine on
  your word. The projects are paused at a safe point first, SelfDrive restarts on the new version and the agents
  continue on the same sessions; if the update fails, they resume right away. An installed SelfDrive downloads the
  new bundle; one running from source fast-forwards its branch (never touching local commits), installs
  dependencies when needed and rebuilds the interface.
- **Update paired machines from here:** "Update" next to a machine that is behind pauses its running projects, has it
  update itself, waits until it is back on the new build and resumes the projects. Also works with machines on older
  versions.

## 0.2.7

- **Agents do what you asked:** the manager and the developer no longer turn a request into their own "safer" or
  fuller version of it (a tunnel request no longer comes back behind a password screen with features cut). Effort
  follows the size of the job: small operational requests are done directly, tests are written for changed code logic,
  checks run once. The auditor flags additions nobody asked for instead of missing extras.
- **Destructive-command guard (Bekçi > Guard):** every shell command of Claude and Codex agents, in any permission mode
  including bypass, is checked against rules. "Warn" stops a command once and asks the agent to make sure; the identical
  command run again goes through. "Block" always refuses. Built-in rules (prune, `compose down -v`, DROP/TRUNCATE,
  FLUSHALL and `push --force` warn by default; `rm -rf`, `reset --hard`, `kill -9`, reboot, firewall, `terraform destroy`,
  publish… can be switched on) plus your own patterns. Every hit is shown in Bekçi's timeline and the project's events.
- **Project servers:** record where a project runs (name, aliases, production/staging/test, SSH, folder, deploy steps).
  Agents turn "deploy to Ahmet" into one server with `server_resolve` and ask instead of guessing when a name fits
  several or none.
- **Prompts per project:** each agent has a "Prompt and tools" button that opens its system prompt. The rules can be
  rewritten for one project (with "back to default" and a notice when SelfDrive's default changes), extra instructions
  now come right after the rules and win over the defaults, and the generated part is shown read-only.
- **Bekçi auto push (per project, off by default):** pushes the current branch once N commits wait, so work does not
  live on one disk only. Never force, pull or merge; skips branches without an upstream and commits that add files that
  look like secrets.
- Agents are told who refused a command: SelfDrive's guard, or their own read-only sandbox.
- More fixes by Ersin KOÇ: hidden symlink targets in docs, UTF-8 in README previews, skill migration paths, Codex
  commands and MCP calls without exit codes or error fields, split multi-byte output, stale WebSocket and mail events,
  malformed custom terminal arguments, exact changelog sections in releases.

## 0.2.6

- **SelfDrive no longer stops itself when an agent fails to start:** stopping a child process whose start had just
  failed (a Codex agent whose project folder was gone) sent SIGTERM to SelfDrive's whole process group, the daemon
  included. Children are now signalled only when they really run.
- **MCP tool annotations:** every SelfDrive tool declares `readOnlyHint`, `destructiveHint`, `idempotentHint` and
  `openWorldHint`, so MCP hosts can warn before a destructive call.
- Many fixes contributed by Ersin KOÇ: pauses and resumes (settings restarts, backup returns and wake-ups wait for
  the resume; manual starts and session picks are refused while held), a disabled auditor can be neither started nor
  messaged, timed Claude rate limits, Codex notify comments, textual non-zero tool exit codes, custom adapter
  placeholders and permissions, overlapping approvals, mail metadata and full text, sign-in state after login,
  WebSocket reconnects, symlinked folders, and cleanup when a project is removed.

## 0.2.5

- **The background-command fix of 0.2.4 now really ends the turn:** Claude Code runs a helper agent right after a turn
  ends, and its stop event was taken as the developer resuming, so a dev server left in the background still kept the
  developer "working" for hours. Only the main agent's own activity counts now. The timeline says when a turn is held
  open, by what, and when it ends.

## 0.2.4

- **What agents leave behind is tracked:** a process an agent started that outlives the script or agent that ran it
  (a test that died and left its headless browser, a dev server from before a restart) stays listed with the project
  and agent it came from, also across a daemon restart. The Processes tab has a "Left behind" section (stop one or
  all, with everything under them), the sidebar's System section sums it up for every project, and a left-behind
  headless browser is stopped by itself after 10 minutes. Agents get `processes`, `stop_process` and `clean_tmp`
  tools, and the manager's status lists what is left behind.
- **Each project's agents have their own temporary folder** (`TMPDIR` under SelfDrive's data folder): its size is
  shown, items untouched for a day and not used by a running process are removed, and it can be cleared by hand.
- **"Waiting for you" list:** the manager's questions for the user sit in the sidebar between Projects and Usage, one
  blinking line each; click one to answer in place. Only the manager writes to it (developer and auditor ask the
  manager), up to 10 open at once, and it can withdraw a question that no longer applies. An answer reaches the
  manager with the question, its reason, the options offered and how long ago it was asked, so a late answer still
  has its context. The pop-up opens only for approvals now.
- **An agent no longer stays "working" forever:** a turn that leaves only background shell commands running (a dev
  server, a watcher) ends after 10 minutes instead of holding every message back; background subagents still hold
  the turn until they finish.
- Settings changes that wait for the turn to end are no longer postponed by notes steered into that turn.
- A Claude session the CLI moved into its background daemon is stopped before SelfDrive resumes it (it used to exit
  at every start).
- README in English, Türkçe, Deutsch, Español and Русский.
- Many robustness fixes contributed by Ersin KOÇ: installer quoting and XML escaping, rollback to the newest previous
  version, Codex notify parsing and session lookup, Claude transcripts and background sessions, process data and
  session locks on Linux, sign-in terminal sizes, delivery and pause around approvals, mail mirrors, trigger
  messages, custom adapter entries, and session loss handling in the interface.
- Tests pass on macOS as well as Linux.

## 0.2.3

- **The agents' own browser:** Claude and Codex agents get a headless browser of their own (Playwright MCP, a
  throw-away profile) for UI checks with textual evidence (accessibility snapshot, console, network). It never touches
  your browser or screen and works on servers without a display. Chromium is downloaded once on first use; on a Linux
  server install its libraries once as root: `npx playwright install-deps chromium`. Settings → Agent browser turns it
  off.

## 0.2.2

- **Move a project to another machine:** its board (task numbers kept), comments, history, evidence, chat, waiting
  messages and checkpoints go along; the agents start fresh there with a hand-over note. Local API:
  `GET /api/local/projects/:id/export`, `POST /api/local/projects/import` (copy the folder itself with rsync or git).
- **Full-auto no longer stops between phases:** with full-auto on, the next phase starts by itself; "ask me" applies
  only when full-auto is off.
- **Codex manager:** a live clock while the model prepares its next step ("model is preparing its reply · 45 s") and
  "compacting the conversation" while Codex compacts; the "0s" that never moved is gone.
- **Sessions:** Claude transcripts of folders with spaces in their name are found; Codex conversations started
  elsewhere (e.g. in the Codex app) that ran commands in the project are listed; a session can be continued by pasting
  its id; a picked Codex conversation brings its last messages into the chat, and says clearly when it is open in
  another app instead of silently starting a new one.
- **Agents are told the project runs again** after a full stop, and never operate SelfDrive's own window or API.
- **Chat:** full Markdown (tables, links, quotes, task lists); raw HTML is not rendered; Codex app directives hidden.
- Toolbar switches (autopilot, full-auto, watchdog) react to clicks again; a side panel's open/closed state is per
  project.
- New bundled skill **admin-ui**: tokenised design system, app shell, reusable components and UX rules for admin panels.
- Local API: send a message to an agent, remove a project from the list (its folder is kept).
- Many robustness fixes contributed by Ersin KOÇ: morning reports (clock skew, boundary commits, older incidents),
  watchdog and pause around approvals, Codex turns and usage, Claude stdin failures, bounded terminal sizes, safer
  trigger patterns, skill folders with links, and unusable `adapters.json` entries skipped instead of crashing.
- Tests run the same on macOS and Linux.

## 0.2.1

- `sudo selfdrive …` on a server now keeps your shell's language when it hands over to the service user (PAM could
  reset it to the system default).

## 0.2.0

- **Interface languages:** English, Türkçe, Deutsch, Español and Русский for the whole interface, the daemon's
  messages, the built-in guide (14 pages per language) and the macOS menu bar app. It follows the browser; change it
  in Settings → Appearance or on the sign-in screen. The first screen's language also becomes the agents' language
  (now also German, Spanish, Russian). The installer and the `selfdrive` command speak English, or Turkish under a
  Turkish locale. Translators: `pnpm i18n:extract`, then `node scripts/i18n-validate.mjs`.
- The first-run setup link is now `…/#setup=CODE` (the old `#kurulum=` still works).

## 0.1.0 — first public release

SelfDrive runs AI coding agents (Claude Code, Codex, opencode or any ACP agent) as a small team per project —
manager, developer, optional auditor — around a kanban board, unattended if you want, steered from a browser.

- **Team and board:** per-role CLI, model, effort and permission; a kanban the agents drive through MCP tools,
  phases, work-in-progress limit, acceptance criteria, full history; a planning wizard that writes the project
  documents and the plan before any code.
- **Verification:** what changed per task, your "done" checks, an independent auditor that accepts or rejects
  criterion by criterion.
- **Unattended:** heartbeats, full-auto, an auto-wake fuse, the watchdog (hung commands, memory pressure, limits),
  pause and safe restart, usage limits with automatic resume, a morning report, git checkpoints per task.
- **Fallback agents:** up to four backups per role, retries on temporary provider errors, hand-over notes, back to
  the primary after the task; a model picker with context, reasoning, list price and subscription vs per-token.
- **Several machines:** pairing over Tailscale or https, one screen for all of them, install on a new machine with
  one command, one-click updates, terminals and agent CLI install/sign-in on any machine, one inbox for everything
  that waits for you.
- **One project on two machines:** linked by git identity, branch rule with a pre-push guard, the main machine merges
  after audit, branch watching, a threaded mailbox between the machines.
- **Projects from a git URL**, with a per-repository deploy key arranged through your own `gh` login.
- **Install:** release bundles for macOS and Linux (x64/arm64) with dependencies included, the official Node.js build,
  sha256-checked, run as a launchd/systemd service (a dedicated user on Linux).
- Interface and guide in Turkish; agent instructions in English.
- **Security review before release** (source review of every trust boundary, fixes with regression tests):
  - a malformed cookie on a websocket upgrade could stop the daemon; it is now ignored;
  - login: a brake shared by all addresses on top of the per-address one (some tunnels let the client choose its
    address), password check off the event loop, bounded memory;
  - writes into a project (agent documents, CLAUDE.md/AGENTS.md block) never follow symlinks and never touch hidden
    folders such as `.git` or `.claude`; skills imported from GitHub keep no symlinks; opencode file access checks
    the real path;
  - the developer cannot rewrite a task's text (the auditor verifies against it) or file work as already done;
    automation patterns that could hang the daemon are refused;
  - paired machines: a peer writes only its own mailbox threads and links, mirrored text is size-limited, the exact
    build is shown to paired machines only, pairing tries are counted per address, relayed answers cannot run as a
    page here, self-update accepts plain names and tailnet/https sources only;
  - Linux install as root: `sudo selfdrive` is a root-owned copy that hands everything in the data folder to the
    service user, the service logs to the journal, and a re-run refuses symlinks in the data folder.
  - first-run password setup needs a one-time code only SelfDrive's own account can read (the installer opens or
    prints the link; `selfdrive setup-link`, `selfdrive reset-password`);
  - a role set to read-only stays read-only in full-auto (escalations are refused, reading is allowed);
  - a shared login lock shows its cause in "Bana düşenler"; a pairing from elsewhere cannot give a loopback address.
- **Performance:** a task change sends that task instead of the whole board (≈0.5 KB instead of ≈5 MB on an
  8,000-task board), board indexes, gzip for large answers and compression on the live connection.
