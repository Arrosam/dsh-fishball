/**
 * RUNNING-SUBAGENTS amendment (the lead's relay of the user's request, 2026-11-29), the K1 part:
 * every session summary of a successful sessions_list gains the required integer
 * `runningSubagents` (how many of the session's direct subagents run now); `running` keeps its
 * meaning and the summary stays closed (additionalProperties false). Values are the requirement's
 * words and fixture data, not the implementation's.
 */
export const RUNNING_SUBAGENTS = Object.freeze({
  id: Object.freeze({ ep: 'RUNSUB-EP-01', bva: 'RUNSUB-BVA-01', dt: 'RUNSUB-DT-01' }),
  tool: 'sessions_list',
  field: 'runningSubagents',
  /** The summary's fields before the amendment, all still required. */
  kept: Object.freeze(['sessionId', 'title', 'workspaceId', 'running', 'pendingInteraction']),
  integerType: 'integer',
})

const summary = (rest = {}) => ({ sessionId: 'fbtest-runsub-s1', title: 'fbtest runsub', workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: false, ...rest })
const without = (key) => { const s = summary(); delete s[key]; return s }
const list = (...sessions) => ({ ok: true, sessions })

/** Success results the output schema admits (BVA on the count, EP on running × count) and refuses. */
export const RUNNING_SUBAGENTS_RESULTS = Object.freeze({
  accepted: Object.freeze([
    ['no session', list()],
    ['0 running subagents', list(summary())],
    ['1 running subagent, root idle (the reported bug)', list(summary({ runningSubagents: 1 }))],
    ['several running subagents, root running', list(summary({ running: true, runningSubagents: 3 }))],
    ['two sessions with different counts', list(summary(), summary({ sessionId: 'fbtest-runsub-s2', runningSubagents: 2 }))],
  ]),
  refused: Object.freeze([
    ['runningSubagents missing (the old shape)', list(without('runningSubagents'))],
    ['runningSubagents a fraction', list(summary({ runningSubagents: 1.5 }))],
    ['runningSubagents a numeric string', list(summary({ runningSubagents: '1' }))],
    ['runningSubagents a boolean', list(summary({ runningSubagents: true }))],
    ['runningSubagents null', list(summary({ runningSubagents: null }))],
    ['running missing beside runningSubagents', list(without('running'))],
    ['an extra summary member (still closed)', list(summary({ runningJobs: 0 }))],
  ]),
})
