# Security

Please report vulnerabilities privately through GitHub: **Security → Report a vulnerability** on this repository.
Do not open a public issue for them.

What to keep in mind when running SelfDrive:

- **An agent in a bypass permission mode is a remote shell.** Anyone who can sign in to SelfDrive can make an agent run
  commands as the user SelfDrive runs as. The daemon listens on `127.0.0.1` only; put strong authentication in front of
  any tunnel you add.
- The password is set once, from the machine itself; sign-ins use an HttpOnly, SameSite=Strict session cookie, and
  failed attempts are rate-limited.
- **Paired machines trust each other fully** (a paired machine can do what you can do on the other one). Pairing needs
  a one-time code shown on the other machine; each side keeps only a hash of the token it issued. The machine-to-machine
  listener binds to the Tailscale address and serves `/mesh/*` only; plain http is refused outside the tailnet.
- On Linux the installer runs SelfDrive as a dedicated `selfdrive` user, never as root. Release bundles and the Node.js
  build are checked against the sha256 in the release manifest before anything runs.
- Deploy keys SelfDrive arranges for a repository are per machine and per repository, write-enabled, added through your
  own `gh` login, and removed again when you remove that machine.
