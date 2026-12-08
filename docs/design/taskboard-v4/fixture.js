'use strict'
// Disposable in-memory fixture for the v4 mockup; reload restores it. IDs identify everything; titles are data.
const V4 = Object.freeze({
  status: Object.freeze({ working: 'in_progress', blocked: 'blocked', review: 'awaiting_review', done: 'done', dropped: 'dropped' }),
  /** Work tasks' open statuses, in the pulse and section order; the watching kind follows as its own lane. */
  open: Object.freeze(['in_progress', 'blocked', 'awaiting_review']),
  closed: Object.freeze(['done', 'dropped']),
  kind: Object.freeze({ work: 'work', watching: 'watching' }),
  statusNames: Object.freeze({ in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', done: 'Done', dropped: 'Dropped' }),
  /** A watching task's chip names its state, not the raw status (blocked = armed, in_progress = fired). */
  watchNames: Object.freeze({ blocked: 'Watching', in_progress: 'Fired', done: 'Done', dropped: 'Dropped' }),
  lane: 'watching', laneName: 'Watching',
  hook: Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' }),
  waitingForOwner: 'waiting_for_owner',
  /** The manual tables per kind (README §1): what Fishball may set, what the owner and the host do. */
  table: Object.freeze({
    work: [
      ['(new)', 'taskboard_add: in_progress, or blocked + block{reason, hook}', '—', '—', '—'],
      ['in_progress', 'blocked (+block), awaiting_review (+review), done, dropped', 'Drop', '→ blocked while a session waits', 'Yes, with no running/waiting/unknown session'],
      ['blocked', 'blocked (re-block), awaiting_review, done, dropped', 'Drop', 'hook resolves in place; → in_progress when a session runs', 'Yes, once its hook resolved'],
      ['awaiting_review', 'dropped', 'Approve → done; Send back → in_progress; Drop', '→ in_progress when a session runs', 'No'],
      ['done', 'dropped', 'Reopen → in_progress', '—', 'No'],
      ['dropped', 'done', 'Reopen → in_progress', '—', 'No'],
    ],
    watching: [
      ['(new)', 'taskboard_write_watch_hook {instruction, task} only (blocked, armed)', '—', '—', '—'],
      ['blocked · Watching', 're-arm (blocked + watch), done, dropped', 'Drop', 'fires → in_progress; dependents unlock', 'No'],
      ['in_progress · Fired', 're-arm (blocked + watch), done, dropped', 'Drop', '—', 'Yes, until it moves'],
      ['done / dropped', 'dropped ↔ done', 'Reopen → in_progress (no arm)', '—', 'No'],
    ],
  }),
})

function boardFixture() {
  const projects = [
    ['p_default', 'Default Project', null], ['p_app', 'Fishball app', null], ['p_mobile', 'Mobile', 'p_app'],
    ['p_conn', 'Connector', 'p_app'], ['p_research', 'Research', null],
  ].map(([id, name, parent]) => ({ id, name, parent }))
  const s = (id, name, state) => ({ id, name, state })
  const dep = (on) => ({ hook: 'dependency', on })
  const tasks = [
    { id: 't_m0', project: 'p_mobile', kind: 'work', title: 'M0 · Mobile shell spike', status: 'in_progress', sessions: [s('S-41aa07', 'Shell desk', 'running')] },
    { id: 't_m1', project: 'p_mobile', kind: 'work', title: 'M1 · Pairing flow', status: 'blocked', block: dep('t_m0'), sessions: [] },
    { id: 't_m2', project: 'p_mobile', kind: 'work', title: 'M2 · Push notifications', status: 'blocked', block: dep('t_m1'), sessions: [] },
    { id: 't_m3', project: 'p_mobile', kind: 'work', title: 'M3 · Offline queue', status: 'blocked', block: dep('t_m2'), sessions: [] },
    { id: 't_store', project: 'p_mobile', kind: 'work', title: 'Submit to TestFlight', status: 'blocked', block: { hook: 'time', at: '15 Dec 09:00' }, sessions: [] },
    { id: 't_icon', project: 'p_mobile', kind: 'work', title: 'Pick the app icon', status: 'blocked', block: { hook: 'userFeedback', question: 'Which icon?' }, sessions: [] },
    { id: 't_publish', project: 'p_mobile', kind: 'work', title: 'Publish the release notes', status: 'blocked', block: dep('w_mail'), sessions: [] },
    { id: 'w_mail', project: 'p_mobile', kind: 'watching', title: 'Release mail arrives', note: 'Then publish the notes (t_publish).', status: 'blocked',
      watch: { hookTitle: 'Release mail', hookKind: 'poll', line: 'Poll every 5 min · next check 14:05', state: 'armed' }, sessions: [] },
    { id: 'w_rc4', project: 'p_conn', kind: 'watching', title: 'DSH rc.4 is published', note: 'Re-run the MCP surface check.', status: 'blocked',
      watch: { hookTitle: 'rc.4 on npm', hookKind: 'poll', line: 'Poll every 1 h · next check 15:00', state: 'armed' }, sessions: [] },
    { id: 't_relay', project: 'p_conn', kind: 'work', title: 'Relay approvals to the phone', status: 'awaiting_review', sessions: [s('S-9d41f0', 'Relay desk', 'idle')] },
    { id: 't_tokens', project: 'p_conn', kind: 'work', title: 'Rotate hosted tokens', status: 'blocked', reason: 'waiting_for_owner', sessions: [s('S-5ac3b2', 'Token desk', 'waiting')] },
    { id: 't_host', project: 'p_research', kind: 'work', title: 'Check DSH host API changes', status: 'in_progress', sessions: [] },
    { id: 't_icons_old', project: 'p_mobile', kind: 'work', title: 'Redraw the status icons', status: 'done', sessions: [] },
    { id: 'w_old', project: 'p_mobile', kind: 'watching', title: 'Beta signups reach 50', status: 'done', watch: { hookTitle: 'Signup count', hookKind: 'poll', line: 'Poll every 1 h', state: 'fired' }, sessions: [] },
  ]
  const memos = ['Owner prefers screenshots in every design review.']
  return { projects, tasks, memos }
}

/** The scenario steps (mockup chrome): each rewrites the fixture the way the host and Fishball would. */
const SCENARIO = Object.freeze([
  { title: 'The board under v4', caption: 'No To do: M0 runs, M1–M3 wait on a dependency chain, TestFlight waits for a date, the icon waits for your answer. Two watching tasks are armed; "Publish the release notes" waits on the release mail watch.' },
  { title: 'The release mail watch fires', caption: 'Host: the watching task becomes Fired (in_progress) and its dependent unlocks in the same commit. Fishball gets one merged wake (see the Wake tab).',
    apply: (b) => { const w = task(b, 'w_mail'); w.status = 'in_progress'; w.watch.state = 'fired'; w.watch.line = 'Fired 1 min ago · the script check matched'; task(b, 't_publish').block.unlocked = 'watch w_mail fired' } },
  { title: 'Fishball handles it', caption: 'Fishball attaches a session to "Publish the release notes" (running → In progress) and marks the watch Done. Both stop waking it.',
    apply: (b) => { const p = task(b, 't_publish'); p.status = 'in_progress'; delete p.block; p.sessions = [{ id: 'S-7c1e22', name: 'Notes desk', state: 'running' }]; task(b, 'w_mail').status = 'done' } },
  { title: 'You send a review back', caption: 'Send back on "Relay approvals to the phone": it returns to In progress (not To do). Its idle session stays attached and Fishball is woken with your reason until a session runs.',
    apply: (b) => { const r = task(b, 't_relay'); r.status = 'in_progress'; r.owner = 'Retry when the phone drops the connection.' } },
  { title: 'You reopen a done task', caption: 'Reopen on "Redraw the status icons": it goes to In progress with your instruction and wakes Fishball until it starts a session or blocks it with a hook.',
    apply: (b) => { const t = task(b, 't_icons_old'); t.status = 'in_progress'; t.owner = 'The blocked icon is too close to the review one.' } },
])
function task(board, id) { return board.tasks.find((t) => t.id === id) }

/** The migration sample (README §6): a v3.2 board and what v4 makes of each row. */
const MIGRATION = Object.freeze([
  ['M0 · Mobile shell spike', 'todo', 'in_progress (wakes; Why: was To do)', 'todo → in_progress'],
  ['M1 … M7 (seven tasks)', 'todo', 'in_progress each, one merged wake', 'Fishball then blocks M1–M7 on a dependency chain'],
  ['Fix the sidebar overflow (sent back, idle session)', 'todo + owner instruction', 'in_progress, binding and instruction kept', 'instruction repeats while due'],
  ['Upgrade the release scripts (procedure, not started)', 'todo; steps todo', 'in_progress; steps in_progress, no session', 'each step: Needs a session'],
  ['Check the MCP surface after rc.4', 'watching (no session)', 'watching task · blocked (Watching), same arm', 'converted in place'],
  ['Publish the release notes (idle session attached)', 'watching', 'work · blocked on dependency → new watching task "Watch: Release mail"', 'split; the arm moves'],
  ['Retry the hosted relay', 'in_progress, fired watch', 'in_progress, watch removed', 'fire kept in activity'],
  ['Everything blocked / awaiting_review / done / dropped', 'unchanged', 'unchanged, kind work', ''],
])
