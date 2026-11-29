/**
 * The task board guide (contract §3; the user asked for a guide on 2026-11-22 because the board was
 * often left stale): one section of Fishball's own system prompt. It says when to use the tools and
 * what the host decides, so Fishball plans big goals, attaches its sessions and drives tasks forward
 * (the user, 2026-11-29: "it can plan big goals itself, push goals forward on its own, and
 * coordinate the sessions"). The tool descriptions say how; this says when.
 */
import { GUIDE, STATUS, TOOL } from './constants.js'

export const GUIDE_TEXT = [
  '**Task board.** Your task board is the plan of the work you manage. Keep it current.',
  `- Break a large goal into tasks and subtasks with ${TOOL.add}. New tasks are ${STATUS.todo}.`,
  `- Start a task by attaching the managed session that works on it with ${TOOL.attach} (a session may serve several linked tasks). The host moves a ${STATUS.todo} task to ${STATUS.inProgress}; you never set ${STATUS.inProgress} yourself. While an attached session runs, its tasks stay ${STATUS.inProgress}. While one waits for the user (a question, plan review or permission), the host holds its tasks ${STATUS.blocked} and returns them to ${STATUS.inProgress} when the wait ends; answer the question through its usual channel.`,
  `- When a task's sessions are stopped, decide: mark it ${STATUS.done}, ${STATUS.awaitingReview} (it waits for the user, who changes it when they choose), ${STATUS.blocked} or ${STATUS.dropped}, or prompt its session(s) to continue. Every status you set applies at once; nothing waits for a confirmation. Record what you learn in its note and progress.`,
  `- The board wakes you for a ${STATUS.todo} or ${STATUS.inProgress} task whose attached sessions are all stopped. A routine (${TOOL.setRoutine}) limits how often a task wakes you; without one it wakes you after each of your turns until you act on it.`,
  '- A refused status change says why and which statuses are allowed; follow its hint instead of retrying.',
].join('\n')

/** Register the guide in the manager's prompt scope; its disposal removes it with the tools. */
export function registerGuide(agentCtx) {
  const prompt = agentCtx.systemPrompt
  prompt.section({ name: GUIDE.sectionName, order: prompt.getSectionOrder(GUIDE.anchor) + GUIDE.offset, text: GUIDE_TEXT })
}
