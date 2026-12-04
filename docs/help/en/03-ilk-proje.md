# First project: the Planning wizard

## 1. Add the project

At the top left, press the **+** button in the **PROJECTS** header.

![New project](../img/new-project.png)

- **Folder**: where the project will live. The browser at the top of the window shows the folders of the machine on screen and
  starts from that machine's **project folder** (`~/Developer/projects` if it exists, otherwise `~/selfdrive-projects`).
  - Each part of the path bar is clickable; **Project folder** / **Home** take you back there; the **filter** box narrows the
    list; the eye icon shows hidden files; **New folder** creates a folder where you are and selects it.
  - Folders are listed first, files in a faded color (with size and date). Git repositories show with a red folder, and the
    technology (Node, Go, Python…) and folders that are already SelfDrive projects show with a label.
  - A click selects, double-click or Enter goes inside, Backspace goes up to the parent folder, the arrow keys move around.
  - The preview on the right describes the selected folder: its contents, the git branch, CLAUDE.md / AGENTS.md, the start of the README.
  - If you type a path into the **Folder** field and press Enter, the browser goes there. If you don't choose a folder and only
    type a **Name**, the project is created in its own subfolder inside the project folder.
- **Start with the Planning wizard**: leave it on if you're starting from scratch.

## 2. What are you building?

The wizard has four steps. In the first you describe the project: what it will do, who will use it, the must-have features and
the constraints. If the folder already has code, tick the last box; the manager reads it first.

![Wizard: what are you building](../img/plan-brief.jpg)

## 3. Technology

- **Let AI suggest**: the manager prepares 2-3 options; for each you see its components, pros, cons and why it fits.
  Pick one.
- **I'll decide myself**: write the technologies you want to use.

![Wizard: technology](../img/plan-stacks.jpg)

When you press **Start planning**, the manager gets to work. You can close the window; planning continues in the background and
the window reopens when it's ready.

## 4. Planning: how the manager organizes the project

The manager follows the steps of the **project-planning** skill that ships with SelfDrive:

1. **Understands:** Reads the summary and the chosen technology; if the folder has code, it studies that first. It pins down
   what's in and out of scope, the users, and what "done" means.
2. **Writes the documents** (under `docs/agents/`, shown in the Documents panel):
   - **brief**: problem, users, scope, success criteria (required)
   - **architecture**: technology and why, components, data model, running and deployment
   - **decisions**: decisions made, their alternatives and the reasoning
   - **conventions**: folder layout, code rules, test strategy, the "done" definition for every task (required)
3. **Splits it into phases:** `P01` is always the foundation (project skeleton, checks, the simplest path that works end to end).
   Each later phase delivers a slice the user can see.
4. **Writes the tasks:** like `P02-T03 — Add the sign-in form`; every task has context, what to do, dependencies and `- [ ]`
   acceptance criteria. `P01` tasks go into **To do**, the rest into **Backlog**.
5. **Runs a consistency check:** Is every feature covered by a task, do dependencies only point backwards, does every task have
   a checkable criterion, do the documents and tasks say the same thing, are tests planned.
6. **Presents it to you.** During this time no work is given to the developer and no code is written.

## 5. Review

![Wizard: review](../img/plan-review.jpg)

- You see the **summary**, the **phases**, the **consistency check** and the **documents**. Clicking a document name opens its content.
- If there's something you don't like, write it in the **Request changes** box. The manager updates the documents and tasks and
  presents the plan again.
- When you're ready, **Accept and start**. The manager gives the first task to the developer and work begins.

During planning the manager may suggest a skill; an approval window appears:

![Skill suggestion](../img/skill-approval.jpg)

To open the wizard later, use the **wand icon** (Plan) in the toolbar.

Next: [Screen layout](04-ekran.md)
