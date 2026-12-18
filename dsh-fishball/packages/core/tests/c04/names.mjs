/**
 * C04 core names, data only: shared by ../c04-task-cards-system.test.mjs (parent) and ./sys-world.mjs (child side of
 * the booted DSH). Product values are the requirement's words (the port method, its answer); the rest is fixture data
 * and harness timing.
 */
export const C04 = Object.freeze({
  /** The board port's new method (R8) and the instance member of R7. */
  method: 'feedbackAnswered',
  /** How the harness port answers feedbackAnswered: resolves ok, rejects, answers {ok:false}, or has no such method. */
  mode: Object.freeze({ ok: 'ok', reject: 'reject', refuse: 'refuse', absent: 'absent' }),
  answer: Object.freeze({ ok: Object.freeze({ ok: true, resolved: true }), refused: Object.freeze({ ok: false, code: 'fbtest-c04-refused' }) }),
  rejection: 'fbtest-c04: feedbackAnswered rejects',
  task: Object.freeze({ A: 'fbtest-c04-task-a', B: 'fbtest-c04-task-b', unknown: 'fbtest-c04-task-unknown' }),
  question: Object.freeze({ one: 'c04-q1', two: 'c04-q2', unknown: 'c04-no-such-question' }),
  option: Object.freeze({ yes: 'Yes', no: 'No' }),
  unknownCard: 'fbtest-c04-no-such-card',
  /** A projected owner question (a waiting provider's questions), as another plugin would register one. */
  projected: Object.freeze({ source: 'fbtest-c04-projected', cardId: 'fbtest-c04-projected-card', rowId: 'fbtest-c04-row' }),
  homeLabel: 'fbtest-c04-core',
  /** Harness timing only, never an oracle. */
  budget: Object.freeze({ frameMs: 10_000, turnMs: 60_000, quietMs: 2_000, testMs: 300_000, pollMs: 100 }),
})
