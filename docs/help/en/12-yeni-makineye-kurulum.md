# Installing on a new machine

You install SelfDrive on another computer or server with a single command from your running SelfDrive. When the install finishes, the new
machine is paired with yours and shows up in the machine switcher.

## Requirements

| Where | What |
|---|---|
| **Source machine** (where SelfDrive runs) | Machine-to-machine connection **on**; Tailscale on; a release package ready (below). |
| **New machine** | macOS or Linux (x64/arm64, glibc — Ubuntu, Debian, Fedora…). On the same Tailscale account and on. `curl` and `tar`. |

The new machine does **not** need Node.js, a compiler or npm; the installer brings its own Node. musl-based systems such as Alpine
are not supported.

## Step by step

**1. Prepare the release package (on the source machine, once).** In the SelfDrive folder:

```
pnpm release
```

It only takes committed code; it produces packages with dependencies ready for macOS, Linux x64 and Linux arm64 (the Linux
packages are built with Docker, which takes a few minutes). Run it again whenever you update SelfDrive.

**2. Get the install command.** Machine switcher → **Add and manage machines…** → **Install on a new machine** → **Create install command**.
A command like this appears (valid for 30 minutes):

```
curl -fsSL http://100.x.y.z:1881/mesh/install/… | sh
```

If you're on a machine you're not sitting at and that has no password, `selfdrive invite` in a terminal gives the same command.

**3. Run the command on the new machine.**

- **Linux server:** as `root` (`sudo -i` or SSH as root). The installer creates a system user named `selfdrive` and runs SelfDrive
  as that user; the agents **never run as root**. Data is in `/var/lib/selfdrive/.selfdrive`.
- **Mac or your own Linux account:** as your own user (not root). Data is in `~/.selfdrive`.

The installer does the following in order and prints each step:

1. Detects the platform and gets the version info.
2. Downloads Node.js from nodejs.org and the SelfDrive package from the source machine; compares the **SHA-256 checksums** of both
   with the values in the version info. If they don't match, it stops without installing anything.
3. Installs and starts it as a service (macOS: launchd, Linux: systemd). It starts on its own at boot and comes back up if it crashes.
4. Turns on the machine-to-machine connection and **pairs** with the source machine.

The last lines say `✓ SelfDrive … installed` and `Paired: …`.

**4. Start using the new machine.** On the source machine, choose the new machine in the machine switcher; the screen switches to it.
You don't need to set a separate password on the new machine: you manage it from the source machine, through the pairing. If you
want, you can later set that machine's own password from the single-use link given by `selfdrive setup-link`; since only the account
SelfDrive runs under can read the code, no one else on that machine can set a password before you.

- **Agent tools:** machine switcher → **agent tools…**. Install Claude Code, Codex or opencode from there.
- **Sign in:** **Sign in** in the same window; the tool's sign-in flow opens on that machine and you see it in your browser. This is
  how you activate your subscription; sign-in details stay on that machine.
- **Project:** each project runs on the machine where its code is. The New project window shows that machine's folders and starts
  from the **Project folder**: `~/Developer/projects` if it exists, otherwise `~/selfdrive-projects` (on a Linux server
  `/var/lib/selfdrive/selfdrive-projects`). If you only type a name without choosing a folder, the project is created in its own
  subfolder in this folder.

## Commands on the new machine

| Command | What it does |
|---|---|
| `selfdrive status` | version, service, whether it's running |
| `selfdrive logs` | follows the log |
| `selfdrive restart` / `stop` / `start` | manages the service |
| `selfdrive pair-code` | a 10-minute pairing code for this machine (to add it from another machine) |
| `selfdrive invite` | an install command from this machine for another machine |
| `selfdrive setup-link` | shows the single-use link for the first password again |
| `selfdrive reset-password` | deletes the password, signs everyone out, gives a link for a new password |
| `selfdrive rollback` | goes back to the previous version |
| `selfdrive uninstall` | removes the service and the program (data is kept) |

## Uninstalling

In a terminal on that machine (on Linux as `root` or with `sudo`):

```
selfdrive uninstall
```

It stops and removes the service and deletes the program and its own Node.js. **Data is kept** (projects, pairings, agent tools and
their sign-ins): `~/.selfdrive` (on a Linux server `/var/lib/selfdrive/.selfdrive`). If you want to delete that too, run the `rm -rf …`
line the command prints at the end. On Linux the user the installer created also stays; to delete it completely,
`sudo userdel -r selfdrive` (it goes along with its home folder, the projects in it and the SSH keys).

Also remove the machine from the other machines' lists: on the main machine, Machines → the **trash can** on that machine's row. GitHub
deploy keys given to it through SelfDrive are deleted from GitHub at the same time (the approval window lists which repositories).

## Updating

Prepare the new package on the source machine with `pnpm release`. In the Machines window, an **Update** button appears on the row of a
paired machine running a different version: press it and that machine downloads the package, verifies its checksum, switches to the new
version and restarts, and the row updates with the new version. A machine with running agents isn't updated (pause the project first).
For a package with a changed Node version, run the install command on the machine again. Data, pairings, installed agent tools and
sign-ins are kept; the previous version is kept for `selfdrive rollback`.

## If something goes wrong

- **"checksum mismatch"**: the downloaded file is corrupted or has been changed. Nothing was installed; try again, and if it
  keeps happening, run `pnpm release` on the source machine again.
- **"this setup link is invalid or has expired"**: 30 minutes have passed; get a new command.
- **"127.0.0.1:1881 is in use"**: a SelfDrive (or something else) on that machine is already using this port.
  If you're updating, the installer stops its own service; otherwise give another port with `SELFDRIVE_PORT=1882`.
- **Pairing didn't happen**: the install is still complete. Pair by hand from the Machines window; on the new machine,
  `selfdrive pair-code` gives the code.
- **Details**: `selfdrive logs` (on macOS and user installs `~/.selfdrive/daemon.log`; on a Linux server installed as root, the system log: `sudo journalctl -u selfdrive`).

Next: [Shared project on two machines](13-iki-makine-ortak-proje.md)
