'use strict'
// Disposable in-memory fixture; reload restores it. IDs identify everything; names and titles are data.
const Facts = Object.freeze({
  status: Object.freeze({ working: 'in_progress', blocked: 'blocked', review: 'awaiting_review', watching: 'watching', todo: 'todo', done: 'done', dropped: 'dropped' }),
  open: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching', 'todo']),
  statusNames: Object.freeze({ in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', watching: 'Watching', todo: 'To do', done: 'Done', dropped: 'Dropped' }),
  // Why a task needs the owner (Home's first zone) or is stuck (Blocked zone); the host's reasons.
  reason: Object.freeze({ review: 'review', stepReview: 'step_review', waiting: 'waiting_for_owner', question: 'user_feedback', nextStep: 'next_step', authored: 'authored' }),
})
function boardFixture() {
  const projects = [
    ['p_default', 'Default Project', null], ['p_app', 'Fishball app', null], ['p_ui', 'Task board UI', 'p_app'],
    ['p_conn', 'Connector', 'p_app'], ['p_research', 'Research', null], ['p_2025', 'Archive 2025', null],
  ].map(([id, name, parent]) => ({ id, name, parent }))
  const s = (id, name, state) => ({ id, name, state })
  const { working, blocked, review, watching, todo, done, dropped } = Facts.status
  const R = Facts.reason
  const tasks = [
    { id: 't_editor', project: 'p_ui', title: 'Add the procedure editor', status: blocked, reason: R.stepReview, step: 'Design frontend mockups', sessions: [s('S-77c210', 'Mockup desk', 'idle')] },
    { id: 't_home', project: 'p_ui', title: 'Redesign the board Home', status: working, sessions: [s('S-41aa07', 'Design desk', 'running'), s('S-0b93e1', 'Mock desk', 'running')] },
    { id: 't_scripts', project: 'p_ui', title: 'Upgrade the release scripts', status: blocked, reason: R.nextStep, step: 'Develop', sessions: [] },
    { id: 't_overflow', project: 'p_ui', title: 'Fix the sidebar overflow', status: todo, sessions: [] },
    { id: 't_icons', project: 'p_ui', title: 'Redraw the status icons', status: done, sessions: [] },
    { id: 't_relay', project: 'p_conn', title: 'Relay approvals to the phone', status: review, sessions: [s('S-9d41f0', 'Relay desk', 'idle')] },
    { id: 't_tokens', project: 'p_conn', title: 'Rotate hosted tokens', status: blocked, reason: R.waiting, sessions: [s('S-5ac3b2', 'Token desk', 'waiting')] },
    { id: 't_mcp', project: 'p_conn', title: 'Check the MCP surface after rc.4', status: watching, sessions: [] },
    { id: 't_host', project: 'p_research', title: 'Check DSH host API changes', status: working, sessions: [s('S-19be4f', 'Verify desk', 'running')] },
    { id: 't_market', project: 'p_research', title: 'Compare agent boards', status: blocked, reason: R.question, sessions: [] },
    { id: 't_notes', project: 'p_research', title: 'Summarise the lab notes', status: todo, sessions: [] },
    { id: 't_inbox', project: 'p_default', title: 'Reply to the release thread', status: todo, sessions: [] },
    { id: 't_old1', project: 'p_2025', title: 'Ship v2 board', status: done, sessions: [] },
    { id: 't_old2', project: 'p_2025', title: 'Retire the routines', status: dropped, sessions: [] },
  ]
  const procedures = [{ id: 'pr_se', name: 'Software engineering' }, { id: 'pr_intel', name: 'Intel gathering' }, { id: 'pr_plan', name: 'Planning' }]
  const memos = ['Owner prefers screenshots in every design review.']
  return { projects, tasks, procedures, memos }
}
