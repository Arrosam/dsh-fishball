'use strict'
// Disposable in-memory fixture for the v4 mockup; reload restores it. IDs identify everything; titles are data.
const V4 = Object.freeze({
  status: Object.freeze({ working: 'in_progress', blocked: 'blocked', review: 'awaiting_review', watching: 'watching', done: 'done', dropped: 'dropped' }),
  /** Work tasks' open statuses, in the pulse, bar and section order; the watching kind follows as its own lane (not in the bar). */
  open: Object.freeze(['in_progress', 'blocked', 'awaiting_review']),
  closed: Object.freeze(['done', 'dropped']),
  kind: Object.freeze({ work: 'work', watching: 'watching' }),
  statusNames: Object.freeze({ in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', watching: 'Watching', done: 'Done', dropped: 'Dropped' }),
  /** A watching task has two statuses, watching and dropped. While watching, its chip names its arm's state: Watching (armed) or Fired. */
  watchState: Object.freeze({ armed: 'armed', fired: 'fired' }),
  watchNames: Object.freeze({ watching: 'Watching', fired: 'Fired', dropped: 'Dropped' }),
  lane: 'watching', laneName: 'Watching',
  hook: Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' }),
  waitingForOwner: 'waiting_for_owner',
  /** The manual tables per kind (README §1): what Fishball may set, what the owner and the host do. */
  table: Object.freeze({
    work: [
      ['(new)', 'taskboard_add: in_progress, or blocked + block{reason, hook}', '—', '—', '—'],
      ['in_progress', 'blocked (+block), awaiting_review (+review), done, dropped', 'Drop', '→ blocked while a session waits', 'Yes, while no session is running, waiting or unknown (also just created, reopened, sent back or migrated)'],
      ['blocked', 'blocked again (new hook replaces the old), awaiting_review, done, dropped', 'Drop', 'hook resolves in place (unlocks); → in_progress when a session runs or the wait ends', 'Yes, once its hook resolved; quiet while it is pending or a session waits on you'],
      ['awaiting_review', 'dropped', 'Approve → done; Send back → in_progress; Drop', '→ in_progress when a session runs (rework)', 'No, it waits for you'],
      ['done', 'dropped', 'Reopen → in_progress', '—', 'No'],
      ['dropped', 'done', 'Reopen → in_progress', '—', 'No'],
    ],
    watching: [
      ['(new)', 'only taskboard_write_watch_hook {instruction, task: {title, note?, project?, procedure?}, sourceTaskId?}: hook and armed task in one commit', '—', '—', '—'],
      ['watching · armed', 're-arm (watching + watch {hookId, taskId?}, or taskboard_write_watch_hook {instruction, taskId}), dropped', 'Drop', 'fires: watch.state → fired, one wake cause; its dependents unlock in the same commit', 'No'],
      ['watching · Fired or no arm', 're-arm, dropped', 'Drop', '—', 'Yes, until Fishball re-arms or drops it (quiet while one of its sessions runs, waits or is unknown)'],
      ['dropped', '—', 'Reopen → watching with no arm and the instruction', '—', 'No'],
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
    { id: 't_publish', project: 'p_mobile', kind: 'work', title: 'Publish the release notes', status: 'blocked', block: dep('w_notice'), sessions: [] },
    { id: 'w_notice', project: 'p_mobile', kind: 'watching', title: 'Release notice', note: 'Then follow up with the release notes (t_publish).', status: 'watching', since: '2d',
      watch: { hookId: 'wh_notice', hookTitle: 'Release notice from dispatch', hookKind: 'poll', state: 'armed', next: '14:05' }, sessions: [] },
    { id: 'w_rc4', project: 'p_conn', kind: 'watching', title: 'DSH rc.4 is published', note: 'Re-run the MCP surface check.', status: 'watching', since: '5d',
      watch: { hookId: 'wh_rc4', hookTitle: 'rc.4 on npm', hookKind: 'poll', state: 'armed', next: '15:00' }, sessions: [] },
    { id: 't_relay', project: 'p_conn', kind: 'work', title: 'Relay approvals to the phone', status: 'awaiting_review', sessions: [s('S-9d41f0', 'Relay desk', 'idle')] },
    { id: 't_tokens', project: 'p_conn', kind: 'work', title: 'Rotate hosted tokens', status: 'blocked', reason: 'waiting_for_owner', sessions: [s('S-5ac3b2', 'Token desk', 'waiting')] },
    { id: 't_host', project: 'p_research', kind: 'work', title: 'Check DSH host API changes', status: 'in_progress', sessions: [] },
    { id: 't_icons_old', project: 'p_mobile', kind: 'work', title: 'Redraw the status icons', status: 'done', sessions: [] },
    { id: 'w_old', project: 'p_mobile', kind: 'watching', title: 'Beta signups reach 50', status: 'dropped', watch: null, sessions: [] },
  ]
  const memos = ['Owner prefers screenshots in every design review.']
  return { projects, tasks, memos }
}

/** The scenario steps (mockup chrome): each rewrites the fixture the way the host and Fishball would. */
const SCENARIO = Object.freeze([
  { title: 'The board under v4', caption: 'No To do: M0 runs, M1–M3 wait on a dependency chain, TestFlight waits for a date, the icon waits for your answer. Two watching tasks are armed; "Publish the release notes" waits on the release notice watch.' },
  { title: 'The release notice watch fires', caption: 'Host: the watching task stays Watching with its chip Fired, and its dependent unlocks in the same commit. Fishball gets one merged wake with the watch and its reaction (see the Wake tab).',
    apply: (b) => { const w = task(b, 'w_notice'); w.watch.state = V4.watchState.fired; w.watch.firedAt = '14:05'; task(b, 't_publish').block.unlocked = 'watch w_notice fired' } },
  { title: 'Fishball reacts and keeps watching', caption: 'Fishball attaches a session to "Publish the release notes" (running → In progress) and re-arms the watch with the same hook for the next notice. Both stop waking it.',
    apply: (b) => { const p = task(b, 't_publish'); p.status = 'in_progress'; delete p.block; p.sessions = [{ id: 'S-7c1e22', name: 'Notes desk', state: 'running' }]; const w = task(b, 'w_notice').watch; w.state = V4.watchState.armed; w.next = '14:10'; delete w.firedAt } },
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
  ['Check the MCP surface after rc.4', 'watching (no session)', 'watching task · watching (armed), same arm', 'converted in place; its procedure, if any, kept'],
  ['Publish the release notes (idle session attached)', 'watching (with a session)', 'work · blocked on a dependency → new watching task "Watch: Release notice" in the same Project, which takes the arm', 'split; the session stays on the work task'],
  ['Retry the hosted relay', 'in_progress, fired watch', 'in_progress, watch removed', 'fire kept in activity'],
  ['Everything blocked / awaiting_review / done / dropped', 'unchanged', 'unchanged, kind work', ''],
])
