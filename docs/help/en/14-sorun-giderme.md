# Troubleshooting

**The agent doesn't start and says "not installed".** Make sure the tool is installed and on your `PATH` (`claude --version`,
`codex --version`). If you start SelfDrive from the menu bar, open it once from a terminal with `pnpm start`.

**The manager is stopped and not moving forward.** Check whether there's an alert on the bell in the toolbar. The fuse may have blown;
choose "Resume" in the alert or raise the fuse limit. Make sure autopilot is on.

**The "Trust this folder?" question.** Claude asks this the first time it opens in a folder. Choose **Yes** on the card that appears
in the agent's header.

**Limit reached.** The project pauses on its own and resumes at the reset time. The address bar says when it will resume.

**I forgot the password.** On the machine SelfDrive runs on, `selfdrive reset-password` (from source: `node scripts/reset-password.mjs`).
Everyone is signed out and a single-use link for a new password is printed; open it on that machine.

**It says sign-in is closed to everyone.** If more than 30 wrong passwords are tried from different addresses within ten minutes, SelfDrive
closes sign-in to everyone (you too) for up to 10 minutes; once it reopens, **For me** shows when it happened and how many attempts
there were. If it wasn't you, someone else has your tunnel address: close the tunnel or change its address, and change your password if
it's short. The agents keep working in the meantime.

**Where is the data?** `~/.selfdrive/`: the database, skills you added, the log (`daemon.log`). Use `SELFDRIVE_HOME` for another
location and `SELFDRIVE_PORT` for another port.

**The machine doesn't show up in the list of SelfDrives on the network.** Check that SelfDrive is open on that machine, that
**Machine-to-machine connection** is on, and that Tailscale is on with the same account on both machines. If it still doesn't show up,
type that machine's Tailscale address (`100.x.y.z` or `machine.tailnet.ts.net`) into **If it's not in the list, enter the address by hand**.

**"Connection refused" / "unreachable".** SelfDrive on the other machine is off, its machine-to-machine connection is off, or Tailscale
isn't connected. On Linux servers, make sure the firewall allows traffic coming in on the `tailscale0` interface.

**"The pairing with this machine is no longer valid".** The pairing was removed on the other machine. Pair again from the Machines window.

**Where are the pairings and the machine identity?** `~/.selfdrive/node.json` (this machine) and `~/.selfdrive/peers.json` (paired machines,
with permissions only you can read). If `peers.json` is deleted, all pairings are gone.
