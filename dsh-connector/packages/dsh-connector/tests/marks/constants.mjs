/**
 * Vocabulary for the marks suite (DESIGN.md §28 "Hand over" row; the user's decisions of 2026-11-20,
 * R1–R6; the shipped names the lead confirmed that day). The marks part is dsh-agent-connector's
 * browser half: Hand over / Take back in the session header and the row menu, "Managed by <agent>"
 * beside the title, the managed mark on sidebar rows. The world is the U-DRAW one (the real UI
 * backend, the connector's and embed-UI's real browser code in a scripted page), so its vocabulary
 * is reused, never restated; only the marks' own values are added here.
 */
export { ATTR, BACKEND, CODES, EXPECT, FIXTURE, MARKS, MARKUP_TAGS, SLOT, TAG, TEXT, TOOL, WAIT } from '../../ui/tests/draw/constants.mjs'
export { FISH, WRENCH } from 'dsh-connector-test-helpers/static/icon-set'

/** The SDKs every row runs on (the suite files' names). */
export const SDKS = Object.freeze(['0.2.1-rc.5', '0.2.2-rc.1'])

/** The page sets of the presence table (MARKS-DT-01): connector client entry C, embed-UI U, UI backend B. */
export const PRESENCE = Object.freeze([
  Object.freeze({ rule: 1, label: 'C + U + B', connector: true, embed: true, backend: true, marks: true }),
  Object.freeze({ rule: 2, label: 'C + B (no embed-UI)', connector: true, embed: false, backend: true, marks: true }),
  Object.freeze({ rule: 3, label: 'U + B (no connector client entry)', connector: false, embed: true, backend: true, marks: false }),
  Object.freeze({ rule: 4, label: 'C, no UI backend', connector: true, embed: false, backend: false, marks: false }),
  Object.freeze({ rule: 5, label: 'C + U, no UI backend', connector: true, embed: true, backend: false, marks: false }),
])

/**
 * MARKS-RUN rows (running-cases.mjs): the managed row's fish flips exactly while DSH's own row dot
 * spins (the lead's relay, 2026-11-29: dsh-client-ui-workspace 0.2.2-rc.3 Rows.tsx sessionStatuses
 * and tree.ts runningChildCount). DSH's words: the pending kinds that show a warning dot instead of
 * the spinner ('approval', 'plan-review', 'question'), one kind that does not ('other'), and the
 * CSS media feature the still fish follows. The session ids are fixture data.
 */
export const RUNNING = Object.freeze({
  id: 'MARKS-RUN',
  pending: Object.freeze({ approval: 'approval', planReview: 'plan-review', question: 'question', other: 'other' }),
  /** Direct subagents A and B of the row, A's own child G, and a session outside the row's tree. */
  sessions: Object.freeze({ childA: 'fbtest-run-child-a', childB: 'fbtest-run-child-b', grandchild: 'fbtest-run-grandchild', stranger: 'fbtest-run-stranger' }),
  /** A subagent's summary origin in DSH's sessions list. */
  subagentOrigin: 'subagent',
  /** A truthy `running` that is not the boolean true (DSH compares with === true). */
  truthyNotTrue: 1,
  reducedMotion: 'prefers-reduced-motion',
})

/**
 * MARKS-MULTI rows (multi-cases.mjs): one DSH with several agents (several Fishball instances or
 * other paired principals). Fixture data only; the words are MARKS.words / TEXT. `renamed` is the
 * chosen agent's new name in a rename (or a swap) while the dialog is open.
 */
export const MULTI = Object.freeze({
  id: 'MARKS-MULTI',
  renamed: 'Indexer Prime',
})
