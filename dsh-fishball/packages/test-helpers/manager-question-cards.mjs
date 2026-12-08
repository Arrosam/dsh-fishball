/**
 * The manager question cards' shared data (UI and backend cases use the same batches). Deeply frozen:
 * several suites import it in one process, so a case that mutated it would change it for the others.
 */
import { deepFreeze } from './frozen.mjs'

export const FORM = deepFreeze({
  ask: 'ask_user', legacy: 'ask_user_question', program: 'run_code',
  answer: '/api/fishball/asks/answer',
  origin: 'https://fishball.test',
  kind: 'question', open: 'open', slot: 'conversation.input.dock',
  first: {
    id: 'branch', header: 'Release target', question: 'Which branch should receive the build?',
    options: [{ label: 'Preview', description: 'Build for review' }, { label: 'Stable' }],
  },
  second: {
    id: 'checks', question: 'Which checks should run?', multi_select: true,
    options: [{ label: 'Lint' }, { label: 'Smoke tests' }],
  },
  free: { id: 'branch', question: 'What name should appear on the report?' },
  text: 'Nightly report',
  sessionId: 'fishball-manager-fixture',
  otherSessionId: 'ordinary-session-fixture',
  cardA: 'release-card', cardB: 'report-card',
})

export const batch = deepFreeze([FORM.first, FORM.second])
export const freeBatch = deepFreeze([FORM.free])
export const batchAnswers = deepFreeze([
  { id: FORM.first.id, selected: [FORM.first.options[0].label] },
  { id: FORM.second.id, selected: FORM.second.options.map(({ label }) => label) },
])
export const freeAnswers = deepFreeze([{ id: FORM.free.id, selected: [], custom: FORM.text }])
