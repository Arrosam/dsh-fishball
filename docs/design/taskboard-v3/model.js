// Disposable, in-memory fixture. IDs, never display paths, identify a project or task.
class BoardFacts {
  static home = ''
  static defaultId = 'default'
  static status = Object.freeze({ working: 'in_progress', blocked: 'blocked', review: 'awaiting_review', watching: 'watching', todo: 'todo', done: 'done', dropped: 'dropped' })
  static open = Object.freeze(Object.values(this.status).slice(0, -2))
  static statusNames = Object.freeze({in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', watching: 'Watching', todo: 'To do', done: 'Done', dropped: 'Dropped'})
  static running = 'running'
  static instructionLimit = 500
  static longNote = 120
  static percent = 100
  static shortPath = 3
  static fixture() {
    const { working, blocked, review, watching, todo, done, dropped } = this.status
    const folders = [
      [this.defaultId, 'Default Project'], ['release', 'Release kit'], ['studio', 'Studio notes'], ['empty', 'Field research'], ['spring', 'Spring handoff'],
      ['distribution', 'Distribution', 'release'], ['graphics', 'Cover artwork', 'release'], ['desktop', 'Desktop', 'distribution'],
      ['mac', 'macOS', 'desktop'], ['signing', 'Signing', 'mac'], ['print', 'Print proofs', 'spring'],
    ]
    const session = (id, name, state) => ({ id, name, state })
    const tasks = [
      ['t_inbox', this.defaultId, 'Gather requests for the next release', todo, 0],
      ['t_build', 'release', 'Assemble the release candidate', working, 65, 'Build the desktop bundle from the signed assets and compare its manifest against the last candidate. Record any changed checksums before handing it to review.', [session('S-83ac12', 'Build desk', this.running)]],
      ['t_captions', 'release', 'Confirm final captions', blocked, 40, 'Waiting for the approved artwork credit.'],
      ['t_notes', 'release', 'Review the release notes', review, 100, 'Compare the change list with the release manifest.', [session('S-71bc4e', 'Editorial desk', 'idle')]],
      ['t_proof', 'release', 'Approve the print proof', review, 95, 'Check the cover crop and the final colophon.'],
      ['t_receipt', 'release', 'Watch for the delivery receipt', watching, 80, 'Hook: delivery receipt in the print mailbox.'],
      ['t_handoff', 'release', 'Prepare the handoff', todo, 0],
      ['t_manifest', 'release', 'Collect the source manifest', done, 100, 'The release manifest is filed.'],
      ['t_insert', 'release', 'Add a second insert', dropped, 10, 'Superseded by the colophon.'],
      ['t_hash', 'signing', 'Verify the signed installer', working, 55, 'Compare the signed image with the manifest.', [session('S-92cd04', 'Signing desk', this.running)]],
      ['t_art', 'graphics', 'Export the cover artwork', done, 100],
      ['t_studio', 'studio', 'Index the reference sheets', todo, 15],
      ['t_spring', 'print', 'Approve the spring proof', done, 100, 'Approved at the press check.'],
      ['t_paper', 'print', 'Source an alternate paper', dropped, 20],
    ]
    return { projects: folders.map(([id, name, parent = this.home]) => ({id, name, parent})),
      tasks: tasks.map(([id, project, title, status, progress, note = '', sessions = []]) => ({id, project, title, status, progress, note, sessions, history: []})) }
  }
}
class BoardModel {
  constructor() { Object.assign(this, BoardFacts.fixture()) }
  project(id) { return this.projects.find(p => p.id === id) }
  children(id) { return this.projects.filter(p => p.parent === id) }
  direct(id) { return this.tasks.filter(t => t.project === id) }
  path(id) {
    const path = []
    for (let p = this.project(id); p; p = this.project(p.parent)) path.push(p)
    return path.reverse()
  }
  // Iterative: a deep folder path is navigation, not a task nesting limit.
  subtree(id) {
    const ids = new Set(), queue = [id]
    while (queue.length) { const key = queue.pop(); ids.add(key); for (const p of this.children(key)) queue.push(p.id) }
    return ids
  }
  scope(id) { const projects = this.subtree(id); return this.tasks.filter(t => projects.has(t.project)) }
  static open(t) { return BoardFacts.open.includes(t.status) }
  static completed(tasks) { return tasks.length > 0 && !tasks.some(this.open) }
  static sessions(tasks) { return new Set(tasks.flatMap(t => t.sessions.map(s => s.id))).size }
  close(t, status) {
    t.history.push({ from: t.status, to: status, released: t.sessions.map(s => s.id) })
    t.sessions = []; t.status = status
  }
  reopen(t, instruction) {
    t.history.push({from: t.status, to: BoardFacts.status.todo, instruction}); t.status = BoardFacts.status.todo
  }
  // Same in-memory close as Drop. Retain identity, notes, progress and history in Default Project.
  deleteProject(id) {
    if (!id || id === BoardFacts.defaultId) return
    const subtree = this.subtree(id)
    for (const t of this.tasks.filter(t => subtree.has(t.project))) {
      if (t.status !== BoardFacts.status.dropped) this.close(t, BoardFacts.status.dropped)
      t.project = BoardFacts.defaultId
    }
    this.projects = this.projects.filter(p => !subtree.has(p.id))
  }
}
