<p align="center">
  <img src="web/src/assets/self-drive-logo.png" alt="SelfDrive" width="360">
</p>

<p align="center">
  <b>Run Claude Code, Codex and OpenCode as an autonomous AI dev team.</b><br>
  Manager, developer and auditor on one kanban board — unattended overnight, across your machines, on your own subscriptions.
</p>

<p align="center">
  <a href="https://github.com/badursun/SelfDrive/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/badursun/SelfDrive"></a>
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/github/license/badursun/SelfDrive"></a>
  <img alt="macOS and Linux" src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-informational">
</p>

```bash
curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh
```

SelfDrive runs AI coding agents as a small team on your own machine. For each project you get a **manager**
that plans and reviews, a **developer** that writes the code in a real terminal, and an optional independent
**auditor** that verifies finished work before it is accepted. They share a kanban board, wake each other up,
and keep going while you are away. You follow and steer everything from a browser.

<p align="center">
  <img src="docs/assets/selfdrive-board.png" alt="SelfDrive: manager, developer and auditor around one kanban board" width="900">
</p>

The agents are the CLIs you already use: [Claude Code](https://code.claude.com/docs),
[Codex](https://github.com/openai/codex), [opencode](https://opencode.ai), or any CLI that speaks the Agent
Client Protocol. Each role can use a different one.

**Languages:** the interface, the built-in guide and the menu bar app are available in English, Türkçe, Deutsch,
Español and Русский (it follows your browser; change it in Settings). Agents write to you in the language you pick.

## Features

- **Project planning wizard**: describe what you want, pick a stack (proposed by the manager or your own), and the manager
  writes the project documents, puts phases and tasks with acceptance criteria on the board and checks the plan for
  consistency. You review, ask for changes, and accept; only then does work start.
- **Manager / developer / auditor per project**, each with its own CLI, model, effort and permission level.
  The manager talks to you in a chat; the developer works in a real terminal you can type into.
- **Kanban board** the agents read and write through MCP tools: phases (`P01`, `P02`… from task titles),
  a work-in-progress limit, acceptance criteria as `- [ ]` lines, history of every move.
- **Verification, not trust**: SelfDrive records what changed while a task ran, runs your "done" checks, and
  (optionally) has the auditor accept or reject the work criterion by criterion. Rejections go back to the
  developer with the findings.
- **Unattended mode**: heartbeats, full-auto driving of the board, an auto-wake fuse, and a watchdog that
  catches hung commands and critical memory pressure. Agents never just stop: if they need you, you get an
  alert with the reason and options.
- **Usage limits**: Claude and Codex session/weekly usage shown live; when a limit is hit the project pauses
  and resumes by itself after the reset.
- **Pause and safe restart**: agents bring their current step to a safe point; SelfDrive can restart and bring
  them back on the same sessions.
- **Morning report**, **git checkpoint per closed task** (with diff and one-click revert), **skills** (bundled,
  vetted ones plus your own), **project documents** referenced from `CLAUDE.md` / `AGENTS.md`.
- macOS **menu bar app** with a project summary, alerts as notifications, pause/resume and start/stop.
- **Several machines, one screen**: pair the SelfDrive on another computer with a one-time code (over Tailscale,
  or the internet through your own https tunnel) and switch the whole workspace to it from the sidebar. Install it on
  a new machine with one command from yours, update it with one click, open terminals on it, install and sign in to
  the agent CLIs there (the sign-in runs on that machine, you see it in your browser).
- **One project on two machines**: link the same git repository on two machines, pick the main one; the other works
  on its own branches and cannot push main, the main machine merges after the auditor passed it. Branch changes are
  watched, and the machines talk through a threaded mailbox (requests, replies, an archive you can search).
- **Fallback agents**: up to four backups per role. Temporary provider errors are retried; after that, or on a usage
  limit or a lost sign-in, the next agent takes over with a hand-over note, and the primary comes back after the task.
  A model picker shows context, reasoning, list price and whether a model runs on your subscription or per token.
- **Bana düşenler**: one inbox for everything that waits for you, on every machine.
- **Git URL projects**: clone a repository straight into a machine's projects folder; for another machine,
  SelfDrive arranges a write deploy key for that one repository through your own `gh` login.

## Requirements

- macOS, or Linux (x64/arm64, glibc) — e.g. a server you reach over Tailscale. The menu bar app and sleep prevention
  are macOS-only.
- At least one agent CLI signed in: `claude`, `codex` or `opencode` (SelfDrive can install them for you).
- From source only: Node.js 24 or newer and pnpm; Xcode command line tools to build the menu bar app.

## Install

```bash
curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh
```

The installer downloads the release bundle for your platform and the official Node.js build, checks both against the
sha256 pinned in the release manifest, installs into `~/.selfdrive`, and starts SelfDrive as a service (launchd or
systemd). Nothing else is needed on the machine. On Linux as root it creates a `selfdrive` user and runs as that user.
At the end it opens (or, on a server, prints) a one-time link, `http://127.0.0.1:1881/#setup=ABCD-EFGH`: open it
**on that machine** and choose a password. The code in it can only be read by the account SelfDrive runs as, so
nobody else on that machine can set the password first. Lost the link: `selfdrive setup-link`.

`selfdrive status | logs | restart | rollback | uninstall` manages it; running the command again updates it.

### From source

```bash
git clone https://github.com/badursun/SelfDrive.git
cd SelfDrive
pnpm install
pnpm build
pnpm start
```

`pnpm start` prints a one-time setup link (`http://127.0.0.1:1881/#setup=…`): open it **on the same machine** and
choose a password. Later sign-ins, including through a tunnel, use that password. Forgot it:
`node scripts/reset-password.mjs` prints a new link.

For development (auto-reload, UI on port 5317): `pnpm dev`.

Menu bar app (optional): `menubar/build.sh --install` builds and opens `~/Applications/SelfDrive Menu.app`.

### On another machine, from yours

**Makineler → Yeni makineye kur** gives a one-line command (`curl -fsSL http://<tailnet-ip>:1881/mesh/install/<token> | sh`,
valid for 30 minutes). Run it on the new machine: it installs from your machine's release and pairs with it at the end.
Later updates are one click (**Güncelle** on that machine's row).

Release bundles: `pnpm release` builds them from the committed code into `release/` (Docker is needed for the
Linux bundles); `pnpm release:publish` uploads the newest one as a GitHub release, which the installer then uses.

## First project

1. **Proje ekle** (Add project): pick a folder. The project's `CLAUDE.md` / `AGENTS.md` are picked up.
2. In each agent's header choose the CLI, model and permission. Bypass modes run commands without asking:
   use them only on code you are comfortable with.
3. Press **Başlat** (Start) to start the agents, then tell the manager what you want built.
4. Turn on **Tam otomatik** (full-auto) when you leave; the board keeps moving and anything that needs you
   becomes an alert, a notification and a line in the morning report.

## Data and configuration

All state lives in `~/.selfdrive/`: the SQLite database, the password hash, your own skills, logs. Nothing is
written to your projects except what the agents do and, if you add project documents, `docs/agents/` plus a
marked block in `CLAUDE.md` / `AGENTS.md`.

| Variable | Default | |
|---|---|---|
| `SELFDRIVE_PORT` | `1881` | HTTP port |
| `SELFDRIVE_HOME` | `~/.selfdrive` | data folder |

A step-by-step guide with screenshots is in [docs/help](docs/help/01-baslarken.md) (Turkish), and in the app under the
book icon at the bottom left.

Custom agent CLIs can be added without code in `~/.selfdrive/adapters.json`; see `docs/guide.tr.md`.

## Security

- The daemon listens on `127.0.0.1` only. Remote access is up to you (a tunnel such as cloudflared or ngrok);
  the password, an HttpOnly session cookie and same-origin checks protect it.
- Paired machines (opt-in, off by default) talk over Tailscale on a separate listener bound to the tailnet address that
  serves only machine-to-machine routes, or over https. Each side keeps only a hash of the token it issued; a peer
  cannot add or remove machines on the other side.
- The first password can only be set from the machine itself, with the one-time setup link the installer prints
  (`selfdrive setup-link` shows it again). Forgot it: `selfdrive reset-password`.
- An agent in a bypass permission mode is a remote shell. Put strong authentication in front of any tunnel.

## Project layout

```
server/      daemon: orchestrator, agent adapters, MCP server, watchdog, reports
web/         browser UI (React + xterm.js)
menubar/     macOS menu bar app (Swift)
skills/      bundled skills with their licenses (skills/NOTICE.md)
agent-kit/   the SelfDrive skill loaded into every agent
tests/       unit tests (pnpm test); e2e tests to come
docs/        user guide (Turkish): docs/help/ (also in the app, the book icon)
scripts/     install helpers, password reset
```

## Development

```bash
pnpm test        # unit tests
pnpm typecheck
pnpm build
```


Tests: `pnpm test` (unit), `pnpm test:e2e` (real daemons with stand-in agents, no subscription use).
## License

Apache License 2.0 — see [LICENSE](LICENSE). Use it, change it, fork it, ship it; keep the [NOTICE](NOTICE)
file (and its attribution) in copies and derivative works. Bundled skills keep their own licenses
([skills/NOTICE.md](skills/NOTICE.md)).
