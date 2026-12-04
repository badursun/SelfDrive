# Skills and project documents

## Skills

A skill is an instruction package that tells an agent how to do a particular kind of work (test-driven development, security review,
planning…). The **Skills** panel in the right sidebar:

- Lists the skills that ship with SelfDrive, with verified source and license. You turn them on and off per project.
- Clicking a skill lets you read and edit its content and set its **Usage rules** (which role, when, whether it's required).
- With **+** you add your own skill: from a GitHub link, from your computer, or by writing it from scratch. A security scan runs
  before anything is added, and nothing is added until you choose.

Skills you add live under `~/.selfdrive/skills/`, not in the project.

The manager can suggest skills that suit the project, with reasons; an approval window opens on screen and the skill is turned on if you approve.
Details: [Feature guide → The manager choosing skills](10-ozellik-rehberi.md).

## Project documents

The **Documents** panel in the right sidebar manages the documents the agents should read (skill matrix, API contract, extra rules…):

- Documents live in the project under `docs/agents/`.
- A marked section is added to `CLAUDE.md` / `AGENTS.md`, so Claude, Codex and opencode see them outside SelfDrive too.
  The part you wrote isn't touched.
- Each document has a "when should it be read" setting and a **required** option.

The documents written by the Planning wizard are in this panel too.

Next: [Settings and the menu bar](09-ayarlar.md)
