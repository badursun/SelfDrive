---
name: project-planning
description: "Plan a new project end to end before any code: project documents, phases, small verifiable tasks on the kanban board, and a consistency check, submitted to the user for approval. Use in SelfDrive planning mode (Projelendirme) and whenever asked to (re)plan a project."
---

# Project planning

You are turning a brief into a plan that a developer agent can execute task by task without coming back to ask what was
meant. The user reviews the plan in a wizard and either accepts it or asks for changes. Nothing is built until they accept.

Rules for the whole procedure:
- Do not dispatch work and do not write application code. You only write documents and tasks.
- Anything the user reads (documents, task titles and descriptions, the plan summary) is in the user's language.
  Code identifiers, commands and file paths stay as they are.
- Prefer boring, well-supported technology and the simplest design that meets the brief. Say what you left out.
- When the brief is silent, decide, and record the decision and its reason. Do not stop to ask; unclear points that
  really need the user go into open_questions in plan_ready.

## 1. Understand

- Read the brief and the chosen stack. If the folder has code, read enough of it (structure, entry points, existing docs,
  `CLAUDE.md` / `AGENTS.md`) to plan around what exists instead of over it.
- Write down: what is in scope, what is explicitly out of scope, who the users are, what "done" means for this project.

## 2. Documents (doc_write)

Write these, short and concrete. Mark `brief` and `conventions` as mandatory.

| Document | Contents |
|---|---|
| `brief` | Problem, users, scope in / out, success criteria, assumptions |
| `architecture` | Stack and why, components and their responsibilities, data model, external integrations, how it runs locally and where it is deployed |
| `decisions` | Numbered decisions: the choice, the alternatives, the reason |
| `conventions` | Project layout, code style, error handling, testing strategy (what is unit / integration / end-to-end tested), how to run checks, definition of done for every task |

Add others only when the project needs them (API contract, data migration plan, security notes).

## 3. Phases

- `P01` is always the foundation: repository layout, tooling, the checks a task must pass (lint, typecheck, tests) and a
  "hello world" path through the real stack.
- Each later phase delivers something the user can see or use (a vertical slice), not a technical layer.
- Each phase has a one-line goal and exit criteria. Usually 3 to 7 phases.

## 4. Tasks (kanban_create)

- Title: `Pxx-Tyy — <verb> <object>`, for example `P02-T03 — Add login form with server validation`.
- One task = one coherent change a developer agent can finish and verify in one sitting. Split anything bigger.
- Description:
  - Context: why, and which documents apply.
  - What to do, concretely (files, endpoints, screens).
  - `Depends on: P01-T02` when it needs earlier work.
  - Acceptance criteria as `- [ ]` lines, each checkable by running or reading something
    (a command and its expected result, a behaviour in the UI, a test that exists and passes).
- Status: tasks of `P01` go to `todo`; everything later goes to `backlog`. Priority `high` only for blockers.

## 5. Consistency check

Go through the plan and record every item honestly with ok true / false and a note when false:

- Every must-have feature in the brief is covered by at least one task.
- Every task belongs to a phase and serves that phase's goal; no orphan or duplicate tasks.
- Dependencies point only to earlier tasks; P01 has no dependencies outside P01.
- Every task has checkable acceptance criteria; no "works correctly" style criteria.
- The stack, names and paths are the same in every document and task.
- Tests are planned (in conventions and in the tasks that need them).
- Out-of-scope items are not hiding in tasks.

Fix what fails, then check again. Only submit with a failing item if it needs the user; explain it in the note.

## 6. Submit (plan_ready)

- `summary`: 5 to 10 lines: what will be built, on what stack, in how many phases, the main decisions, what is out of scope.
- `phases`: each phase and its goal.
- `docs`: the document paths doc_write returned.
- `checks`: the consistency check.
- `open_questions`: only what truly needs the user.

## Revisions

When the user asks for changes: change the documents (doc_write with the same path), the board (kanban_update,
kanban_create, kanban_delete), run the consistency check again, and call plan_ready again. Keep task ids stable where you
can; renumber titles only if the phase changes.
