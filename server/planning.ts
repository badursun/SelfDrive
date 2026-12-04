import type { PlanningState } from './types.ts';

/**
 * Projelendirme (planning) mode: the texts the manager receives at each step. The procedure itself is the bundled
 * project-planning skill; these messages say which step we are in and which tool ends it.
 */
const briefText = (b: PlanningState['brief']) =>
  [
    `What it should do: ${b.goal.trim()}`,
    b.users.trim() && `Who uses it: ${b.users.trim()}`,
    b.features.trim() && `Must-have features:\n${b.features.trim()}`,
    b.constraints.trim() && `Constraints and preferences: ${b.constraints.trim()}`,
    b.existingCode ? 'The project folder already has code: read it first and plan around it.' : 'The project folder is new or nearly empty.',
  ]
    .filter(Boolean)
    .join('\n');

export const PLANNING_HEADER =
  '[SelfDrive planning mode] The user is planning this project in the Projelendirme wizard. Until they accept the plan: ' +
  'do not dispatch work to the developer, do not write application code. Write in the user\'s language for anything they read.';

export function stacksMessage(b: PlanningState['brief']) {
  return `${PLANNING_HEADER}

Step: technology options. Read the brief, look at the project folder, then propose 2 or 3 realistic stacks for THIS project
and submit them with the plan_stacks tool (one call). For each: name, one-line summary, the main components (language,
framework, database, hosting…), pros, cons, and why it fits. Prefer boring, well-supported choices; if the folder already has
code, the first option must be "keep the current stack". Do not create tasks or documents yet.

Brief:
${briefText(b)}`;
}

export function planMessage(p: PlanningState) {
  return `${PLANNING_HEADER}

Step: plan the project. First read the project-planning skill: skill_read(id="project-planning"), and follow it exactly:
write the project documents with doc_write, put phases and tasks on the board with kanban_create, run the consistency check,
then submit with plan_ready. Do not stop before plan_ready.

Brief:
${briefText(p.brief)}

Chosen stack: ${p.stack ?? '(not chosen: pick the safest option for the brief and say why in the plan summary)'}`;
}

export function reviseMessage(p: PlanningState, feedback: string) {
  return `${PLANNING_HEADER}

Step: revise the plan (round ${p.round}). The user asked for these changes:
${feedback.trim()}

Update the documents (doc_write with the same path), the board (kanban_update / kanban_create / kanban_delete), run the
consistency check again and submit with plan_ready.`;
}

export const ACCEPTED_MESSAGE =
  '[SelfDrive] The user accepted the plan. Planning mode is over. Start execution: dispatch the first task of the first phase ' +
  'to the developer (dispatch_task with its task_id), then keep the board moving as usual.';

export const CANCELLED_MESSAGE =
  '[SelfDrive] The user closed the planning wizard without accepting. Planning mode is over; wait for the user\'s instructions. ' +
  'Leave the documents and tasks you created as they are.';

export const NUDGE_MESSAGE =
  '[SelfDrive planning mode] Your turn ended but the plan was not submitted. Continue where you stopped and finish with ' +
  'plan_ready (or plan_stacks if you were asked for stack options). If something blocks you, put it in open_questions.';
