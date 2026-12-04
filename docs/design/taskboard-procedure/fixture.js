'use strict'
// Disposable in-memory fixture; reload restores it. IDs identify everything; names are data.
const Facts = Object.freeze({
  home: '',
  status: Object.freeze({ working: 'in_progress', blocked: 'blocked', review: 'awaiting_review', watching: 'watching', todo: 'todo', done: 'done', dropped: 'dropped' }),
  statusNames: Object.freeze({ in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', watching: 'Watching', todo: 'To do', done: 'Done', dropped: 'Dropped' }),
  step: Object.freeze({ pending: 'pending', open: 'open', review: 'review', done: 'done', skipped: 'skipped' }),
  limits: Object.freeze({ stages: 20, steps: 5 }),
})
// [name, instruction, review]; a stage is an array of steps.
const step = (name, review = false, instruction = '') => ({ name, instruction, review })
function procedureFixture() {
  return [
    { id: 'pr_se', project_id: null, name: 'Software engineering', version: 3, stages: [
      [step('Align')], [step('Research common implementations')],
      [step('Design implementation'), step('Design frontend mockups', true, 'Static HTML mockup and screenshots under docs/design.')],
      [step('Review implementation')], [step('Develop')], [step('Test')], [step('Code review')], [step('E2E test')],
    ] },
    { id: 'pr_intel', project_id: null, name: 'Intel gathering', version: 1, stages: [[step('Investigate')], [step('Cross-verify')], [step('Try to reproduce')]] },
    { id: 'pr_plan', project_id: 'p_app', name: 'Planning', version: 2, stages: [
      [step('Align')], [step('Research existing implementations')], [step('Plan architecture')],
      [step('Review architecture'), step('Design page mockups', true)],
    ] },
    { id: 'pr_ui', project_id: 'p_ui', name: 'UI polish', version: 1, stages: [[step('Collect screenshots')], [step('Fix'), step('Update mockup', true)]] },
  ].map(p => ({ ...p, stages: p.stages.map(steps => ({ steps })) }))
}
// A task snapshot: a copy of a library procedure with per-step state. Editing the library never touches it.
function snapshot(procedure, stage, states = {}, sessions = {}) {
  let n = 0
  return { source: procedure.id, name: procedure.name, stage, stages: procedure.stages.map((s, index) => ({ steps: s.steps.map(st => {
    const id = 'ps_' + (++n)
    const state = states[st.name] ?? (index < stage ? Facts.step.done : index === stage ? Facts.step.open : Facts.step.pending)
    return { ...st, id, state, sessions: sessions[st.name] ?? [] }
  }) })) }
}
function boardFixture() {
  const procedures = procedureFixture(), by = id => procedures.find(p => p.id === id)
  const { working, blocked, review, todo, done } = Facts.status
  const projects = [['p_default', 'Default Project'], ['p_app', 'Fishball app'], ['p_ui', 'Task board UI', 'p_app'], ['p_research', 'Research']]
    .map(([id, name, parent = Facts.home]) => ({ id, name, parent }))
  const session = (id, name, state) => ({ id, name, state })
  const tasks = [
    { id: 't_editor', project: 'p_ui', title: 'Add the procedure editor', status: working,
      procedure: snapshot(by('pr_se'), 2, { 'Design frontend mockups': Facts.step.review },
        { 'Design implementation': [session('S-41aa07', 'Design desk', 'running')], 'Design frontend mockups': [session('S-77c210', 'Mockup desk', 'idle')] }) },
    { id: 't_scripts', project: 'p_ui', title: 'Upgrade the release scripts', status: blocked, reason: 'next_step',
      procedure: snapshot(by('pr_se'), 4) },
    { id: 't_overflow', project: 'p_ui', title: 'Fix the sidebar overflow', status: todo },
    { id: 't_offline', project: 'p_ui', title: 'Plan offline mode', status: review, procedure: snapshot(by('pr_plan'), 4) },
    { id: 't_host', project: 'p_research', title: 'Check DSH host API changes', status: working,
      procedure: snapshot(by('pr_intel'), 1, {}, { 'Cross-verify': [session('S-19be4f', 'Verify desk', 'idle')] }) },
    { id: 't_icons', project: 'p_ui', title: 'Redraw the status icons', status: done,
      procedure: snapshot(by('pr_ui'), 2, { 'Update mockup': Facts.step.skipped }) },
  ]
  return { projects, procedures, tasks }
}
