# Getting started

SelfDrive runs the AI coding tools on your computer (Claude Code, Codex, opencode) like a project team:

- The **Manager** plans the work, splits it into tasks, hands them to the developer and reviews the result. You talk to it in the chat window.
- The **Developer** writes code in a real terminal. You can type into the terminal yourself too, if you like.
- The **Auditor** (optional) independently verifies every piece of work that is called "done".

The agents work from a shared kanban board, wake each other up, and keep moving while you're away.

## Installation

One line (macOS or Linux; nothing else is needed on the machine):

```bash
curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh
```

The installer downloads the SelfDrive package for your platform and the official Node.js, verifies the checksums (SHA-256) of both,
installs them under `~/.selfdrive` and starts SelfDrive as a service (launchd on macOS, systemd on Linux; it comes up on its own
at boot). If you run it as `root` on Linux, it creates a separate `selfdrive` user and SelfDrive runs as that user.
Running the same command again later updates SelfDrive; your data is kept.

When the install finishes, the browser opens on its own (on Linux the link is printed in the terminal): `http://127.0.0.1:1881/#setup=ABCD-EFGH`.
There you set your password; later sign-ins (through a tunnel too) use this password. The code in the link is single use and
only the account SelfDrive runs under can read it: this way no one else on that machine, and no other program, can set the
password before you. If you lost the link: `selfdrive setup-link`. If you run from source, the link is printed in the output
of `pnpm start`.

After installing, in a terminal: `selfdrive status`, `selfdrive logs`, `selfdrive restart`, `selfdrive rollback` (go back to the
previous version), `selfdrive uninstall` (remove; details: [Installing on a new machine → Uninstalling](12-yeni-makineye-kurulum.md)).

### From source

If you want to develop SelfDrive or would rather not use the installer (requires Node.js 24+ and pnpm):

```bash
git clone https://github.com/badursun/SelfDrive.git
cd SelfDrive
pnpm install
pnpm build
pnpm start
```

## Requirements

- macOS or Linux (x64/arm64, glibc).
- At least one agent tool, signed in to your account: `claude`, `codex` or `opencode`. If none is installed, you can install
  one and sign in from SelfDrive's **agent tools** window.

Next: [Subscriptions and existing sessions](02-abonelik-ve-oturumlar.md)
