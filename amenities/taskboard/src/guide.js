/**
 * The task board guide (docs/plugins/fishball-taskboard.md §3a): a section of every session's
 * system prompt that asks the agent to keep its own board current. The user asked for it
 * (2026-11-22) because the board was often left stale; the tool descriptions alone say what the
 * tools do, not when to call them.
 */
import { GUIDE, STATUS, TOOL } from './constants.js'

export const GUIDE_TEXT = [
  '**Task board.** This session has its own task board. Keep it up to date.',
  `- When the user gives you a new task, add it with ${TOOL.add} right away. Break multi-part work into subtasks.`,
  `- Whenever a task or subtask makes progress, update its status and progress with ${TOOL.update} right away, in the same turn.`,
  `- Setting ${STATUS.done} or 100% files a completion review for the user; it is not completion. The task is then ${STATUS.awaitingReview} until the user confirms it (${STATUS.done}) or it is rejected (back to where it was). Never leave finished work in ${STATUS.todo} or ${STATUS.inProgress}.`,
  '- A message whose source is the task board continuation is not from the user: it names one task to work on next. Read the board, do that task, and end the turn with a reply that states what changed.',
].join('\n')

/** Register the guide in one agent's prompt scope; its disposal removes it with the tools. */
export function registerGuide(agentCtx) {
  const prompt = agentCtx.systemPrompt
  prompt.section({ name: GUIDE.sectionName, order: prompt.getSectionOrder(GUIDE.anchor) + GUIDE.offset, text: GUIDE_TEXT })
}
