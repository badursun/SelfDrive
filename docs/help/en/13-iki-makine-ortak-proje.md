# Shared project on two machines: step by step

Example: you have SelfDrive running on your own Mac; you also want to run a second team (manager + developer + auditor) on the same
project on a Linux server. The Mac will be the **main machine**: merges into main happen only there. The server works on its own
branches. Both use the same GitHub repository.

## 1. Install SelfDrive on the server

1. Make sure Tailscale is on, on the same account, on both the Mac and the server.
2. On the Mac, machine switcher → **Add and manage machines…** → turn on **Machine-to-machine connection**.
3. In the same window, **Install on a new machine** → **Create install command**. Run the command you get on the server as `root`.
   At the end it says `Paired: <the Mac's name>`; the server lands in the **Paired machines** list on the Mac.

Details: [Installing on a new machine](12-yeni-makineye-kurulum.md). Later updates don't need the command: after `pnpm release` on
the Mac, an **Update** button appears on the server's row.

## 2. Install the agent tools on the server and sign in

Switch to the server in the machine switcher (the screen turns to it) → machine switcher → **<server>: agent tools…**

1. Press **Install** next to the tools you'll use (Claude Code, Codex, opencode). SelfDrive installs them into its own folder.
2. **Sign in** next to each tool. The terminal opens on the server and you see it in your browser; sign-in details stay on the server.

| Tool | What happens in the terminal | What you do |
|---|---|---|
| **Claude Code** | A `claude.ai/oauth/authorize…` link and a `Paste code here if prompted >` line | Open the link in your own browser, approve with your Claude account, paste the code you get into the terminal, Enter |
| **Codex** | The address `https://auth.openai.com/codex/device` and a code valid for 15 minutes | Open the address, sign in with your ChatGPT account, enter the code; the terminal finishes on its own |
| **opencode** | A list of providers | Choose the provider with the arrow keys, Enter; for a subscription open the link that appears, for an API key paste it |

When sign-in is done, the tools window says **Signed in**. A tool that isn't signed in shows up in **For me** (the bell at the bottom
left) with a **Sign in** button.

## 3. Open the repository as a project on the server (access is automatic)

With the server on screen, **New project** → **From a git address** → paste the repository address (`git@github.com:user/repo.git`
or `https://github.com/user/repo`) → **Clone and add**.

If your Mac is signed in to the GitHub CLI (`gh auth status`; if not, run `gh auth login` once), the window says **Access: automatic** and
SelfDrive does the following by itself:

1. The server generates its own SSH key for this repository (it only gives access to this repository).
2. The Mac, with your GitHub sign-in, adds this key to the repository as a **deploy key with write access** ("SelfDrive · <server>").
3. The server clones the repository into its own project folder (`/var/lib/selfdrive/selfdrive-projects/<repo>`); the agents can push
   their branches from here.

You don't need to go to GitHub or copy a key. If the Planning wizard is ticked, turn it off: the project is already planned on the Mac.

- You must have admin permission on the repository (to add a deploy key).
- If you sign out of gh (or revoke gh's authorization), the deploy keys gh added are deleted from GitHub too.
- **Non-GitHub repositories / no gh:** copy the key from the **This machine's SSH key** section in the same window and add it to the
  repository yourself (GitHub: Settings → Deploy keys → Add, "Allow write access"), then clone.

## 4. Link the two projects

In the machine switcher, **Back to this machine** (the Mac) → open the project on the Mac → **⋯** → **Shared project (with another machine)…**

- The project on the server shows up in the **Same repository on other machines** section (same remote address or same first commit).
- Choose **Main machine: this machine** → **Connect**.

A badge appears in the toolbar on both sides. The agents on the server now work only on `sd/<server>/…` branches; a git hook stops
them from pushing to main.

## 5. Daily flow

- **Giving work:** For work to be done on the server, turn the screen to the server and write to the manager there (or add it to the
  kanban there). The server's developer opens one `sd/<server>/<topic>` branch per task, commits and pushes the branch.
- **The Mac hears about it:** Every few minutes the Mac pulls the repository; new branches and commits are reported to the Mac's manager
  and land in that branch's thread in Comms → **Machine to machine**.
- **Merging:** The Mac's manager has the auditor review the branch; if the auditor passes it, it merges into main and pushes. When the branch
  is merged, the thread closes on its own and "merged" is passed to the server's manager. If there's a conflict, you're asked.
- **Talking:** Either side opens a thread in Comms → **Machine to machine** (a **Request** waits for the other side's reply, and a yellow
  "waiting for a reply: here" appears). The agents use the same mailbox. **Close** a finished thread; you'll find it in **Archive**.
- **Keeping track:** The bell at the bottom left shows everything waiting for you on both machines in one place.

## Tip: doing something by hand on the server

If you need to run a command on the server (e.g. `git status`, looking at a log), you don't need SSH: with the server on screen,
the project's **⋯** menu → **Terminal in this project…**.

## If something goes wrong

- **The server isn't in the list / can't be reached:** is Tailscale on on both machines; `selfdrive status` on the server.
- **Cloning says "Couldn't access the repository":** if automatic access didn't work (no gh sign-in, you're not an admin on the repository), add the key by hand.
- **"You don't have permission to add a deploy key":** if the repository belongs to someone else, ask the owner for admin permission or to add the key.
- **"Same repository on other machines" is empty:** the repository hasn't been opened as a project on the server, or the two sides point at different repositories.
- **The server's developer can't push to main:** that's expected; pushing its branch is enough.
- **I signed in but the tool still says "not signed in":** close and reopen the tools window (the status is read again).

Next: [Troubleshooting](14-sorun-giderme.md)
