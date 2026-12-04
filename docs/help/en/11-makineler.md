# Machines: several computers, one screen

If SelfDrive is also running on other computers (a second Mac, a Linux server…), you can manage them all from one screen. Each project runs on the machine where its code is; the screen only changes which machine you're looking at.

## Machine switcher

Above the Projects section there's a **MACHINE** row. Click it to list the paired machines; choose one and the whole workspace (projects, agents, kanban, usage, system) switches to that machine. While you're looking at a remote machine, the row is colored and says **REMOTE**; the machine's name also appears in the browser tab's title.

If the remote machine can't be reached, a warning appears both under the row and at the top of the main area. When the connection comes back, the screen refreshes on its own; with **Back to this machine** you can return whenever you like.

## Pairing two machines

1. **On both machines**, machine switcher → **Add and manage machines…** → turn on **Machine-to-machine connection**. While it's off, no machine can connect.
2. On the machine to be added, press **Create pairing code**. A single-use code valid for 10 minutes appears (e.g. `K7M-Q3X`).
3. On the other machine, find that machine in the **Add machine** section, type the code and press **Pair**.

Pairing works both ways: each machine sees the other in its list. If one machine can't be reached from the other (e.g. it has no internet address), the pairing is one-way and the window tells you so.

## Connection path

| Path | When | What you need |
|---|---|---|
| **Tailscale** (recommended) | The machines are on the same Tailscale account | Tailscale on on both machines. **Find SelfDrives on the network** finds them by itself. |
| **Internet** | A machine that doesn't use Tailscale | An **https** address for the machine being connected to, opened with your own tunnel (e.g. Cloudflare Tunnel). It goes into the **Internet address** field on that machine. |

On the Tailscale path, SelfDrive opens a separate door only on that machine's Tailscale address (`100.x.y.z:1881`); only machine-to-machine requests pass through that door, and no port is opened to the internet. On the internet path, plain `http` is refused.

## Installing SelfDrive on a new machine

You can install SelfDrive on a machine that doesn't have it with a single command from here: **Install on a new machine** → run the command on
the new machine → it pairs on its own when the install finishes. Step-by-step: [Installing on a new machine](12-yeni-makineye-kurulum.md).

## Terminal on a machine

Machine switcher → **terminal…** (or the project's **⋯** menu → **Terminal in this project…**) opens a real shell on the machine on
screen; it works on a remote machine too. On a server, the terminal opens as the user SelfDrive runs as (`selfdrive` in an install,
not root).

- Closing the window doesn't close the terminal: when you open it again, the same session comes back with its history. At most 8 terminals per machine.
- **New terminal** opens in the home folder; with **another folder…** you can open it in a project's folder. "Terminal in this project"
  shows the terminal already open in that folder if there is one, otherwise opens a new one.
- The **×** in the list closes the terminal (the process running in it ends too).
- If SelfDrive restarts on that machine (e.g. an update), the terminals close. A machine with an open terminal isn't updated with
  **Update**.

## Agent tools and sign-in

Machine switcher → the **agent tools** window shows whether Claude Code, Codex and opencode are installed on the machine on screen,
their version, and whether they're signed in.

- **Install / Update / Remove:** The tool is installed from npm into SelfDrive's own folder (`~/.selfdrive/tools`). Before installing,
  the package is looked up on npm: if it's deprecated it isn't installed, and if it hasn't had a release in a long time you get a warning.
- **Sign in:** The tool's own sign-in flow opens in a real terminal on that machine, and you see it in the browser. That way you can
  activate your subscription even on a server you're not sitting at. Codex signs in with a device code (link + code); Claude Code
  and opencode give a link, and once you approve, you paste the code into the terminal. Sign-in details stay on that machine.

## Shared project: the same project on two machines

A full example (install, sign-in, repository access, linking, daily flow): [Shared project on two machines](13-iki-makine-ortak-proje.md).

If the same git repository is open as a project on two machines, you can link the two; for example, separate agent teams work on the
same app on a Mac and on a server.

**Linking:** the project's **⋯** menu → **Shared project (with another machine)…**. The window lists the projects on paired machines that
use the same repository (same remote address or same first commit); choose the **main machine** and press **Connect**. A linked project
shows a small badge in the toolbar (a merge icon on the main machine, a branch icon on the other).

**Rules:**
- Code flows through the shared **remote (origin)**.
- The non-main machine works only on `sd/<machine>/<topic>` branches and pushes its branch to origin; it **can't push to main**
  (SelfDrive puts a git hook there; if there's already another hook, it doesn't touch it and tells you).
- The main machine's manager merges these branches into main **after the auditor approves**; on a conflict it asks you.
- On the main machine, SelfDrive pulls origin every few minutes and tells the manager about new branches, new commits, merges and
  deletions.

**Mailbox:** At the top of the Comms tab there's a choice between **On this machine / Machine to machine**. In the machine-to-machine view:
- On the left, **threads**: each thread's title, last message and whose reply it's waiting for ("waiting for a reply: here" in yellow).
  **Open** and **Archive** tabs; search looks in both titles and messages.
- On the right, the selected thread's **timeline**: who (machine + role) wrote to whom, whether it's a message, request or reply, git events.
- At the bottom, the message box: **To** (the other machine's manager, developer or auditor) and **Reply / Request**.
- When a thread is finished, **Close**: it moves to the archive on both machines; one click reopens it. A branch's events are gathered
  in its own thread, and the thread closes on its own when the branch is merged into main.

If the other machine is off at the time, the message stays here as "waiting to be sent" and is sent on its own when the machine comes on.

The agents use the same mailbox (`shared_mail_send`, `shared_mail_list`, `shared_mail_close`); a request from the other machine reaches
the relevant agent with the thread and the sender written in its header.

## Security

- No one without the code can pair; after 5 wrong attempts the code becomes invalid.
- Two paired machines connect to each other with a long, random token. Each machine stores only a hash of the token it issued.
- A paired machine can manage you with full permissions (including starting agents and sending messages). Only pair your own machines.
- A paired machine can't manage your machine list: it can't create pairing codes or add new machines.
- Your browser never connects to another machine directly; requests go through the SelfDrive you're sitting at. Your sign-in password stays on the machine.
- **Remove** deletes the pairing on both sides (the other machine is told too if it's on). Projects aren't touched. GitHub deploy keys
  given to that machine through "From a git address" are deleted from GitHub too; the approval window lists which repositories.

## Good to know

- SelfDrive on the two machines must speak the same protocol version; if they don't match, you're told during pairing.
- Spreading one project's agents across machines (the manager on one machine, the developer on another) isn't available yet; each project runs on a single machine.

Next: [Installing on a new machine](12-yeni-makineye-kurulum.md)
