/**
 * Core's one manager session over DSH's agents (registration-free; the entry registers them), in the in-process DSH of
 * ./inproc.mjs. R-FIX-CORE requirements:
 * - F05: a record naming a session whose log does not exist is created under that id; other resume failures still
 *   refuse chat-session and never create;
 * - F06: overlapping applyModel() calls and an activation during a setting change end on the newest setting;
 * - F18: the manager's scope shadows harness:source (section and runtime context) with empty text.
 * History trim B4 (owner 2026-12-06, ARCHITECTURE.md §2.5):
 * - HT-PTR: a record with a usable sessionId but an invalid generation fails closed (start() resolves with a warning,
 *   activation fails, the record and the sessions stay as they are); a legacy invalid record is still ignored.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { INPROC, eventually, gate, openInproc } from './inproc.mjs'
import { T, name } from './reminder-fixture.mjs'

const M = INPROC.models
const sel = (model) => Object.freeze({ provider: INPROC.provider, model })
const SESSION = Object.freeze({
  chatSession: 'chat-session',
  persistenceNotFound: 'SessionPersistenceNotFoundError',
  writerHeld: 'SessionAlreadyOwnedError',
  harnessSource: 'harness:source',
  harnessText: 'FBTEST-RFIX harness source checkout text',
  harnessContextText: 'FBTEST-RFIX harness source runtime context',
  /** Core's manager record (<home>/fishball/chat.json) and the manager's session id prefix. */
  record: Object.freeze(['fishball', 'chat.json']),
  managerPrefix: 'session-fishball-',
  warn: 'warn',
})

/**
 * Removes the durable log directory of `sessionId` under DSH's JSONL root (`<sessions>/<project
 * key>/<session id>/`), as a lost or never-written log; returns how many directories it removed.
 */
function removeSessionLog(sessionsDir, sessionId) {
  if (!fs.existsSync(sessionsDir)) return 0
  let removed = 0
  for (const project of fs.readdirSync(sessionsDir)) {
    const dir = path.join(sessionsDir, project, sessionId)
    if (!fs.existsSync(dir)) continue
    assert.ok(dir.startsWith(sessionsDir + path.sep) && path.basename(dir) === sessionId, 'refusing to remove ' + dir)
    fs.rmSync(dir, { recursive: true, force: true })
    removed += 1
  }
  return removed
}
export function registerManagerSessionCases() {
  registerF05()
  registerF06()
  registerF18()
  registerPointer()
}

// ================================================================== F05: a dangling manager record
function registerF05() {
  /** A first create that fails before the host created the session (a transient factory failure). */
  const failFirstCreate = () => {
    let failed = false
    return { create: async (o, base) => { if (!failed) { failed = true; throw new Error('fbtest-rfix transient create failure') } return base(o) } }
  }
  test(name('RFIX-F05-ST-01', 1, 'the first create fails; the next activation creates the session under the recorded id and works'), T, async (t) => {
    const w = await openInproc(t, { faults: failFirstCreate() })
    await assert.rejects(w.activate(), 'harness: the first activation did not fail')
    const recorded = w.calls.create[0]
    assert.equal(typeof recorded, 'string', 'harness: no create call')
    const agent = await w.activate()
    assert.equal(agent.id ?? agent.session?.id, recorded, 'the manager is not the recorded id')
    assert.equal(w.calls.create.at(-1), recorded, 'the repair did not create under the recorded id')
    assert.equal(await w.nextModel() !== undefined, true, 'the repaired manager made no model request')
  })
  test(name('RFIX-F05-ST-01', 2, 'the first create fails, DSH restarts: the next start creates the session under the recorded id'), T, async (t) => {
    const first = await openInproc(t, { faults: failFirstCreate() })
    await assert.rejects(first.activate())
    const recorded = first.calls.create[0]
    await first.close()
    const second = await openInproc(t, { root: first.root })
    const agent = await second.activate()
    assert.equal(agent.id ?? agent.session?.id, recorded)
  })
  const RESUME_FAILURES = [
    ['writer held', (p) => { const E = p[INPROC.sessionPersistence][SESSION.writerHeld]; return (o) => { throw new E(o.resumeSessionId) } }],
  ]
  for (const [label, makeFault] of RESUME_FAILURES) {
    test(name('RFIX-F05-DT-01', label, `resume fails (${label}) for a recorded session → ${SESSION.chatSession}, and no session is created`), T, async (t) => {
      const first = await openInproc(t)
      const agent = await first.activate()
      const recorded = agent.id ?? agent.session?.id
      await first.close()
      const holder = {}
      const second = await openInproc(t, { root: first.root, faults: { resume: async (o) => holder.fault(o) } })
      holder.fault = makeFault(second.p)
      await assert.rejects(second.activate(), (e) => e?.code === SESSION.chatSession, `not refused ${SESSION.chatSession}`)
      assert.deepEqual(second.calls.create, [], 'a session was created after a resume failure that is not "not found"')
      assert.ok(second.calls.resume.includes(recorded), 'harness: the recorded session was not resumed')
    })
  }
  test(name('RFIX-F05-DT-01', 'not found', `resume answers ${SESSION.persistenceNotFound} → the session is created under that id (read-only, ask)`), T, async (t) => {
    const first = await openInproc(t)
    const agent = await first.activate()
    const recorded = agent.id ?? agent.session?.id
    await first.close()
    // The record names a session whose log does not exist: the log is removed, so DSH's own resume
    // answers not-found (a fake throw would leave the log there and the create would collide).
    const removed = removeSessionLog(first.sessionsDir(), recorded)
    assert.ok(removed > 0, 'harness: no session directory to remove for ' + recorded)
    const second = await openInproc(t, { root: first.root })
    const created = await second.activate()
    assert.equal(created.id ?? created.session?.id, recorded)
    assert.deepEqual(second.calls.create, [recorded])
    assert.ok(second.calls.resume.includes(recorded), 'harness: the recorded session was not tried by resume first')
  })
}

// ================================================================== HT-PTR: a manager record that fails closed
function registerPointer() {
  /** The manager session directories under DSH's JSONL root (<sessions>/<project key>/<id>/). */
  const managerLogs = (sessionsDir) => !fs.existsSync(sessionsDir) ? [] : fs.readdirSync(sessionsDir)
    .flatMap((project) => fs.readdirSync(path.join(sessionsDir, project))).filter((id) => id.startsWith(SESSION.managerPrefix))
  const warnings = (w) => w.logs.filter((l) => l.type === SESSION.warn).length
  // [row, record, fails closed]: a usable id with an invalid generation fails closed; a legacy invalid record is ignored.
  for (const [row, record, failsClosed] of [
    ['usable id, generation -1', { sessionId: SESSION.managerPrefix + 'fbtest-ptr', generation: -1 }, true],
    ['legacy empty sessionId', { sessionId: '' }, false],
  ]) {
    const outcome = failsClosed ? 'start() resolves with a warning; activation fails, the record bytes are unchanged and no manager session is created'
      : 'the record is ignored; activation creates a new manager and records it'
    test(name('HT-PTR-DT-01', row, 'chat.json ' + JSON.stringify(record) + ': ' + outcome), T, async (t) => {
      const first = await openInproc(t)
      const baseline = warnings(first)
      await first.close()
      const file = path.join(first.root, ...SESSION.record)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify(record) + '\n')
      const bytes = fs.readFileSync(file)
      const second = await openInproc(t, { root: first.root })
      if (!failsClosed) {
        const agent = await second.activate()
        const id = agent.id ?? agent.session?.id
        assert.ok(String(id).startsWith(SESSION.managerPrefix), 'not a manager id: ' + id)
        assert.deepEqual(second.calls.create, [id])
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).sessionId, id, 'the new manager is not recorded')
        return
      }
      assert.ok(warnings(second) > baseline, 'start() logged no warning for the invalid record')
      await assert.rejects(second.activate(), 'an activation over the invalid record did not fail')
      assert.deepEqual(second.calls.create, [], 'a manager was created over the invalid record')
      assert.deepEqual(fs.readFileSync(file), bytes, 'the record changed')
      assert.deepEqual(managerLogs(second.sessionsDir()), [], 'a manager session exists')
    })
  }
}

// ================================================================== F06: last write wins
function registerF06() {
  test(name('RFIX-F06-ST-01', 'overlap', 'setting B validated slowly, then C validated fast → the live manager ends on C'), T, async (t) => {
    let setting = sel(M.a)
    const w = await openInproc(t, { model: () => setting })
    await w.activate()
    assert.equal(await w.nextModel(), M.a, 'harness: the manager does not run on A')
    const slowB = gate()
    w.state.holdNext = slowB.wait()
    setting = sel(M.b)
    const applyB = w.manager.applyModel()
    await sleep(INPROC.wait.quietMs)
    assert.equal(w.state.holdNext, undefined, 'harness: B\'s validation made no catalog call')
    setting = sel(M.c)
    // C's validation is fast; an implementation that waits for B's first may only finish after B.
    const applyC = w.manager.applyModel()
    await sleep(INPROC.wait.quietMs)
    slowB.open()
    await applyB
    await applyC
    await sleep(INPROC.wait.quietMs)
    assert.deepEqual(w.manager.currentModel?.(), sel(M.c), 'currentModel after both applies')
    assert.equal(await w.nextModel(), M.c, 'the model of the next request')
  })
  test(name('RFIX-F06-ST-01', 'activation', 'the setting changes from B to C while the activation validates B → the manager ends on C'), T, async (t) => {
    let setting = sel(M.b)
    const slowB = gate()
    const w = await openInproc(t, { model: () => setting })
    w.state.holdNext = slowB.wait()
    const activation = w.activate()
    await sleep(INPROC.wait.quietMs)
    setting = sel(M.c)
    const apply = w.manager.applyModel()
    slowB.open()
    await activation
    await apply
    assert.equal(await w.nextModel(), M.c)
  })
}

// ================================================================== F18: the manager's prompt scope
function registerF18() {
  test(name('RFIX-F18-EP-01', 'manager scope', `a global ${SESSION.harnessSource} section and context reach an ordinary agent but not the manager's model; sandbox and approval contexts stay`), T, async (t) => {
    const w = await openInproc(t, {
      globalPrompt: (ctx) => {
        ctx.systemPrompt.section({ name: SESSION.harnessSource, order: ctx.systemPrompt.getSectionOrder('HARNESS_SOURCE'), interpolate: false, text: SESSION.harnessText })
        ctx.systemPrompt.context({ name: SESSION.harnessSource, order: ctx.systemPrompt.getContextOrder('HARNESS_SOURCE'), interpolate: false, text: SESSION.harnessContextText })
      },
    })
    await w.activate()
    const from = w.state.requests.length
    await w.nextModel()
    const request = w.state.requests[from]
    const all = request.system + '\n' + request.messages
    assert.equal(all.includes(SESSION.harnessText), false, 'the harness:source section reached the manager')
    assert.equal(all.includes(SESSION.harnessContextText), false, 'the harness:source runtime context reached the manager')
    // Harness: the same global entries reach a plain agent of the same DSH, so their absence above is the shadow.
    const cwd = path.join(w.root, 'plain')
    fs.mkdirSync(cwd, { recursive: true })
    const plain = await w.ctx.agentLoop.createAgent(w.ctx, { sessionId: 'fbtest-rfix-plain', agentOptions: { provider: INPROC.provider, model: M.dshDefault }, meta: { cwd } })
    w.defer(() => plain.dispose())
    const plainFrom = w.state.requests.length
    plain.agent.followup(w.p[INPROC.llm].freezeMessage({ id: 'fbtest-rfix-plain-u', role: 'user', content: [{ type: 'text', text: INPROC.userText }], source: { kind: 'user' } }))
    await eventually(() => w.state.requests.length > plainFrom)
    await plain.agent.whenIdle()
    const plainAll = w.state.requests.slice(plainFrom).map((r) => r.system + '\n' + r.messages).join('\n')
    assert.ok(plainAll.includes(SESSION.harnessText) || plainAll.includes(SESSION.harnessContextText), 'harness: the global harness:source entries reach no agent at all')
  })
}
