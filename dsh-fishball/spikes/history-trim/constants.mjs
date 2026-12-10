/**
 * History-trim spike G0 (docs/design/history-trim/ARCHITECTURE.md §7): the values the gate run shares
 * between its in-process row, its builders and its second-process lease probe. Lab-only test data:
 * every phrase below is synthetic, so the evidence carries no real conversation text.
 */
export const SPIKE = Object.freeze({
  /** The spike's own agent preset: DSH's agent search tools plus the compaction engine (auto off, as core's). */
  preset: 'history-spike',
  idPrefix: 'session-htspike-',
  kinds: Object.freeze({ source: 'src', successor: 'succ', archive: 'arc', archived: 'arcx', removable: 'rm', searcher: 'srch', foreign: 'frgn' }),
  /** The folder of the spike's source and successor, beside the manager's `assistant` folder (a second cwd). */
  spikeFolder: 'history-spike',
  managerRecord: Object.freeze({ directory: 'fishball', file: 'chat.json', cwd: 'assistant' }),
  policy: Object.freeze({ sandbox: 'read-only', approval: 'ask' }),
  /** Rare word-like probe tokens; each names exactly one staged session. */
  probe: Object.freeze({ archive: 'zephyrquokka7731', archived: 'marmotlantern4412', removable: 'quillvortex5520', successor: 'tamarindglyph9086' }),
  title: 'History archive (spike)',
  files: Object.freeze({ state: 'state.json', stage: 'stage.json', cold: 'cold.json', versions: 'versions' }),
  phases: Object.freeze({ stage: 'stage', cold: 'cold' }),
  wait: Object.freeze({ turnMs: 30000, startMs: 5000, stepMs: 25, settleMs: 300 }),
  /** The jsonl backend's kernel lock file beside each log (dsh-session-persistence-jsonl lease.ts). */
  leaseFile: 'session.lock',
  errors: Object.freeze({ owned: 'SessionAlreadyOwnedError' }),
})

/** Verbatim archive prose: Markdown, multilingual text, significant whitespace and a sent reply. */
export const ARCHIVE_TURNS = Object.freeze({
  archive: Object.freeze([
    Object.freeze({ user: 'Plan the move of the  garden shed ' + SPIKE.probe.archive + '\n\n- item one\n- 项目二', assistant: Object.freeze(['## Plan\n\n1. Empty it\n2. **Lift** it  — 用两个人\n\n```text\n  keep  spacing\n```', 'Sent to the owner: the shed moves on Saturday. ' + SPIKE.probe.archive]) }),
    Object.freeze({ user: 'Et après? Ça marche 👍', assistant: Object.freeze(['Danach: weiter. 次のステップ。']) }),
  ]),
  archived: Object.freeze([Object.freeze({ user: 'Archived-flag probe ' + SPIKE.probe.archived, assistant: Object.freeze(['Reply for the archived-flag probe ' + SPIKE.probe.archived]) })]),
  removable: Object.freeze([Object.freeze({ user: 'Removal probe ' + SPIKE.probe.removable, assistant: Object.freeze(['Reply for the removal probe ' + SPIKE.probe.removable]) })]),
})
