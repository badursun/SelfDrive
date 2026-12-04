# Security

Please report vulnerabilities privately through GitHub: **Security → Report a vulnerability** on this repository.
Do not open a public issue for them.

What to keep in mind when running SelfDrive:

- **An agent in a bypass permission mode is a remote shell.** Anyone who can sign in to SelfDrive can make an agent run
  commands as the user SelfDrive runs as. The daemon listens on `127.0.0.1` only; put strong authentication in front of
  any tunnel you add.
- The first password is set from the machine itself, with a one-time setup code that only the account SelfDrive runs
  as can read (so another user or service on that machine cannot claim it first). Sign-ins use an HttpOnly,
  SameSite=Strict session cookie. Wrong passwords are slowed per address, and a spray from many addresses locks
  logins for everybody for up to 10 minutes; the lock and its cause are shown in "Bana düşenler".
- **Roles are a workflow, not a sandbox.** All agents run as the same OS user. A role set to read-only (Codex
  read-only, Claude/opencode plan) stays read-only in full-auto: what it asks beyond that is refused. But an agent
  with a shell can reach anything that user can, including other agents' SelfDrive tokens; use separate machines or
  users for work you need isolated.
- Files SelfDrive writes into a project on an agent's request never follow symlinks and never go into hidden folders
  (`.git`, `.claude`).
- **Paired machines trust each other fully** (a paired machine can do what you can do on the other one). Pairing needs
  a one-time code shown on the other machine; each side keeps only a hash of the token it issued. The machine-to-machine
  listener binds to the Tailscale address and serves `/mesh/*` only; plain http is refused outside the tailnet.
- On Linux the installer runs SelfDrive as a dedicated `selfdrive` user, never as root. `sudo selfdrive …` is a
  root-owned copy that only talks to systemd as root and does everything in the data folder as that user. Release bundles and the Node.js
  build are checked against the sha256 in the release manifest before anything runs.
- Deploy keys SelfDrive arranges for a repository are per machine and per repository, write-enabled, added through your
  own `gh` login, and removed again when you remove that machine.
