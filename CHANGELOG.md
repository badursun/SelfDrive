# Changelog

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
