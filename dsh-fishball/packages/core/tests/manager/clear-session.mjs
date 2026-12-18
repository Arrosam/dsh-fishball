/**
 * Clear (owner decision 2026-12-10): Fishball starts over in a fresh DSH session. Black-box rows from the
 * requirements only (registration-free; manager.test.mjs registers them):
 * - the manager session's clear() (src/manager/session.js) in the in-process DSH of ./inproc.mjs, with a fake of
 *   dsh-workspace's public registry API (create(path) → {sessionIds, attachSession(id)}, archiveSession(id, options));
 * - the private owner clear and public adapter clear (src/manager/service.js) over a bound fake session port.
 * Requirement facts are restated in CLEAR below, never read from the implementation.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { INPROC, T, busyOn, coreModule, eventually, gate, name, openInproc, userTurn } from './inproc.mjs'
import { callerHost, loadCaller, publishInstance, rejectedCalls } from './traced-receiver.mjs'
import { NOTICE_WORLD } from './notice-fixture.mjs'

export const CLEAR = Object.freeze({
  record: Object.freeze({ dir: 'fishball', file: 'chat.json', tempSuffix: '.tmp', blocked: 'EISDIR', retries: 48, cwd: 'assistant' }),
  prefix: 'session-fishball-',
  /** A hook cause (update 2d1ff891), not the owner's Stop. */
  stop: Object.freeze({ kind: 'hook', reason: 'fishball-clear' }),
  archive: Object.freeze({ stopActivity: true }),
  unknownSession: 'WorkspaceUnknownSessionError',
  otherFailure: 'FbtestArchiveFailure',
  logger: 'fishball-manager-session',
  warn: 'warn',
  running: 'running',
  unavailable: 'chat-unavailable',
  sessionError: 'ManagerSessionError',
  missingFile: 'ENOENT',
  encoding: 'utf8',
  members: Object.freeze(['fbtest-clr-member-a', 'fbtest-clr-member-b']),
  /** Steps of the order log (harness words). */
  step: Object.freeze({ cancel: 'cancel', idle: 'idle', archive: 'archive', create: 'create', attach: 'attach' }),
  /** The workspace members of CLR-BVA-01, as the old manager's place among them. */
  membership: Object.freeze({ empty: 'empty', oldOnly: 'old only', oldAndOthers: 'old + others (old twice)' }),
  missing: Object.freeze({ create: 'create', archiveSession: 'archiveSession', both: 'create and archiveSession' }),
  distinctAfterTwo: 3,
  adapter: 'dsh-qq-adapter', kind: 'qq', invalid: 'wake-invalid',
  service: Object.freeze({
    closed: 'closed', errorName: 'ExtensionError',
    clear: 'manager.clearSession', ensure: 'manager.ensureSession',
    notice: Object.freeze({ pluginId: NOTICE_WORLD.legacyId, key: 'fbtest-clr:', text: 'FBTEST clear notice ', first: 'held', raced: 'raced' }),
    home: 'fbtest-clr-svc-', oldId: 'session-fishball-fbtest-clr-old', newId: 'session-fishball-fbtest-clr-new',
  }),
})
const S = CLEAR.step
export const recordPath = (root) => path.join(root, CLEAR.record.dir, CLEAR.record.file)
const folderOf = (root) => path.join(root, CLEAR.record.dir, CLEAR.record.cwd)
/** The durable record's text (undefined when absent). */
export async function recordText(root) {
  try { return await readFile(recordPath(root), CLEAR.encoding) } catch (e) { if (e.code === CLEAR.missingFile) return undefined; throw e }
}
export const recordedId = async (root) => { const text = await recordText(root); return text === undefined ? undefined : JSON.parse(text).sessionId }
export const idOf = (agent) => agent?.id ?? agent?.session?.id
const failure = (errorName) => Object.assign(new Error('fbtest-clr archive failure'), { name: errorName })

/**
 * A fake of dsh-workspace's registry: one workspace whose sessionIds start as `members` and grow by attachSession;
 * every call is appended to `order` with the record's id at that moment. `archiveFails(id)` names the error a call
 * rejects with (undefined = resolves); `archiveHold` (a promise) is awaited by every archive call; `omit` drops members.
 */
export function fakeRegistry({ members = [], archiveFails = () => undefined, omit } = {}) {
  const ids = [...members]
  const order = []
  const fake = { order, root: undefined, archiveHold: undefined }
  const note = async (step, id, extra = {}) => order.push({ step, id, recorded: await recordedId(fake.root), ...extra })
  const workspace = {
    get sessionIds() { return [...ids] },
    async attachSession(id) { await note(S.attach, id); if (!ids.includes(id)) ids.unshift(id) },
  }
  const registry = {
    // dsh-workspace's create refuses a missing directory, so whether the folder exists is recorded.
    async create(folder) { order.push({ step: S.create, folder, existed: fs.existsSync(folder) }); return workspace },
    async archiveSession(id, options) {
      await note(S.archive, id, { options })
      await fake.archiveHold
      const errorName = archiveFails(id)
      if (errorName !== undefined) throw failure(errorName)
    },
  }
  if (omit === CLEAR.missing.create || omit === CLEAR.missing.both) delete registry.create
  if (omit === CLEAR.missing.archiveSession || omit === CLEAR.missing.both) delete registry.archiveSession
  fake.registry = registry
  fake.workspace = workspace
  fake.archived = () => order.filter((o) => o.step === S.archive)
  fake.attached = () => order.filter((o) => o.step === S.attach).map((o) => o.id)
  return fake
}

/** A world over a fake registry (options as fakeRegistry); `worldOptions` go to openInproc (root, faults, service). */
export async function clearWorld(t, registryOptions = {}, worldOptions = {}) {
  const fake = fakeRegistry(registryOptions)
  const w = await openInproc(t, { ...worldOptions, workspaceRegistry: fake.registry })
  fake.root = w.root
  return { w, fake }
}
async function publicManager(w, pluginId) {
  publishInstance(w.ctx, { manager: w.service.manager })
  return (await loadCaller(w.ctx, pluginId)).instance.manager
}

/** Holds the manager `agent` in a running user turn (released at teardown). */
async function holdBusy(w, agent) {
  const busy = busyOn(INPROC.busyText)
  w.state.onRequest = busy.onRequest
  w.defer(() => busy.release())
  userTurn(w, agent, INPROC.busyText)
  await busy.reached
  assert.equal(agent.status, CLEAR.running, 'harness: the manager is not running')
}

/** Spies on the live agent's cancel and whenIdle; entries go to `fake.order`. `idleHold` delays whenIdle. */
export function spyAgent(fake, agent, idleHold) {
  const cancels = []
  const baseCancel = agent.cancel.bind(agent)
  const baseIdle = agent.whenIdle.bind(agent)
  agent.cancel = (reason) => { cancels.push(reason); fake.order.push({ step: S.cancel, reason }); return baseCancel(reason) }
  agent.whenIdle = async (...args) => {
    const result = await baseIdle(...args)
    await idleHold
    fake.order.push({ step: S.idle, status: agent.status })
    return result
  }
  return cancels
}

/** Activates the manager (attached) and returns `{old, oldId}`. */
export async function activated(w) {
  const old = await w.manager.activateAttached()
  const oldId = idOf(old)
  assert.equal(await recordedId(w.root), oldId, 'harness: the record does not name the activated manager')
  return { old, oldId }
}
/**
 * Oracles of every completed clear: the new id, record, create, attach, sessionId(), activate(). S06: once every
 * archive succeeded (or found no session) chat.json is exactly {sessionId}; while a main id awaits a retry
 * (`retryPending`) it may carry more, whose shape is not pinned.
 */
async function assertSwitched(w, fake, fresh, oldId, { retryPending = false } = {}) {
  const newId = idOf(fresh)
  assert.equal(typeof newId, 'string', 'clear did not resolve to a live agent')
  assert.ok(newId.startsWith(CLEAR.prefix), 'the new id does not start with ' + CLEAR.prefix + ': ' + newId)
  assert.notEqual(newId, oldId, 'the new id is the old one')
  if (retryPending) assert.equal(await recordedId(w.root), newId, 'chat.json sessionId')
  else assert.deepEqual(JSON.parse(await recordText(w.root)), { sessionId: newId }, 'chat.json')
  assert.ok(w.calls.create.includes(newId), 'agents.create was not called with the new id')
  assert.ok(fake.attached().includes(newId), 'the fresh session was not attached to the workspace')
  assert.equal(w.manager.sessionId(), newId, 'sessionId() after clear')
  assert.equal(await w.manager.activate(), fresh, 'activate() after clear is not the agent clear returned')
  return newId
}

export function registerClearSessionCases() {
  registerSessionClear()
  registerServiceClear()
}

// ================================================================== session.clear()
function registerSessionClear() {
  test(name('CLR-ST-01', 'running', 'a running turn is cancelled {kind: hook, reason: fishball-clear} and awaited idle before chat.json changes; the record names the new id before any archive; only the old manager is archived, once, with {stopActivity: true} (S06: workspace members are never archived); the fresh session is created, attached and returned'), T, async (t) => {
    const { w, fake } = await clearWorld(t, { members: CLEAR.members })
    const { old, oldId } = await activated(w)
    await holdBusy(w, old)
    const cancels = spyAgent(fake, old)
    const from = fake.order.length
    const fresh = await w.manager.clear()
    const newId = await assertSwitched(w, fake, fresh, oldId)
    assert.deepEqual(cancels, [CLEAR.stop], 'cancel reasons')
    const steps = fake.order.slice(from)
    const at = (step) => steps.findIndex((o) => o.step === step)
    assert.ok(at(S.cancel) >= 0 && at(S.idle) > at(S.cancel), 'the turn was not awaited idle after the cancel')
    assert.notEqual(steps[at(S.idle)].status, CLEAR.running, 'whenIdle resolved while still running')
    const archives = steps.filter((o) => o.step === S.archive)
    assert.ok(archives.length > 0, 'nothing archived')
    assert.ok(steps.indexOf(archives[0]) > at(S.idle), 'an archive came before the turn was idle')
    for (const a of archives) {
      assert.equal(a.recorded, newId, 'archive of ' + a.id + ' before the record named the new id')
      assert.deepEqual({ ...a.options }, CLEAR.archive, 'archive options of ' + a.id)
    }
    assert.deepEqual(archives.map((a) => a.id), [oldId], 'archived ids (the old manager once)')
    assert.ok(steps.findIndex((o) => o.step === S.attach && o.id === newId) > steps.indexOf(archives.at(-1)), 'the fresh session was attached before the archives')
  })

  test(name('CLR-ST-01', 'record unchanged during the stop', 'while the stopped turn is not yet idle, chat.json still names the old session and nothing is archived'), T, async (t) => {
    const { w, fake } = await clearWorld(t, { members: CLEAR.members })
    const { old, oldId } = await activated(w)
    await holdBusy(w, old)
    const idleHold = gate()
    spyAgent(fake, old, idleHold.wait())
    const clearing = w.manager.clear()
    await eventually(() => fake.order.some((o) => o.step === S.cancel))
    await sleep(INPROC.wait.quietMs)
    assert.equal(await recordedId(w.root), oldId, 'chat.json changed before the turn was idle')
    assert.equal(fake.archived().length, 0, 'archived before the turn was idle')
    idleHold.open()
    await assertSwitched(w, fake, await clearing, oldId)
  })

  test(name('CLR-DT-01', 'idle', 'an idle manager is not cancelled; it alone is archived (never the members) and a fresh session opens'), T, async (t) => {
    const { w, fake } = await clearWorld(t, { members: CLEAR.members })
    const { old, oldId } = await activated(w)
    await old.whenIdle()
    const cancels = spyAgent(fake, old)
    await assertSwitched(w, fake, await w.manager.clear(), oldId)
    assert.deepEqual(cancels, [], 'an idle agent was cancelled')
    assert.deepEqual(fake.archived().map((a) => a.id), [oldId])
  })

  test(name('CLR-DT-01', 'no previous manager', 'on a fresh home (no chat.json, no manager folder), clear opens a fresh session whose attach makes <home>/fishball/assistant before workspaceRegistry.create; no id is provably main, so nothing is archived (never its workspace members)'), T, async (t) => {
    const { w, fake } = await clearWorld(t, { members: CLEAR.members })
    assert.equal(await recordText(w.root), undefined, 'harness: a record exists')
    assert.equal(fs.existsSync(folderOf(w.root)), false, 'harness: the manager folder exists')
    await assertSwitched(w, fake, await w.manager.clear(), undefined)
    assert.deepEqual(fake.archived().map((a) => a.id), [], 'archived ids')
    const folders = fake.order.filter((o) => o.step === S.create).map((o) => o.folder)
    assert.ok(folders.length > 0, 'workspaceRegistry.create was not called')
    for (const folder of folders) assert.equal(folder, folderOf(w.root), 'workspace folder')
    assert.ok(fake.order.filter((o) => o.step === S.create).every((o) => o.existed), 'workspaceRegistry.create was called before the folder existed')
  })

  const memberships = [
    [CLEAR.membership.empty, () => []],
    [CLEAR.membership.oldOnly, (oldId) => [oldId]],
    [CLEAR.membership.oldAndOthers, (oldId) => [oldId, ...CLEAR.members, oldId]],
  ]
  for (const [label, membersOf] of memberships) {
    test(name('CLR-BVA-01', label, 'workspace members: ' + label + ' → only the old manager archived, exactly once; never a member or the new id'), T, async (t) => {
      const { w, fake } = await clearWorld(t)
      const { oldId } = await activated(w)
      // Members are set after the manager exists; the fake's attach only adds an id it does not hold.
      const members = membersOf(oldId)
      for (const id of members) await fake.workspace.attachSession(id)
      const fresh = await w.manager.clear()
      const newId = await assertSwitched(w, fake, fresh, oldId)
      const archived = fake.archived().map((a) => a.id)
      assert.deepEqual(archived, [oldId], 'archived ids')
      assert.equal(archived.includes(newId), false, 'the new id was archived')
    })
  }

  test(name('CLR-ST-02', 'clear twice', 'a second clear switches again: three distinct ids; it archives the first fresh session, never the newest'), T, async (t) => {
    const { w, fake } = await clearWorld(t)
    const { oldId } = await activated(w)
    const firstId = await assertSwitched(w, fake, await w.manager.clear(), oldId)
    const from = fake.archived().length
    const secondId = await assertSwitched(w, fake, await w.manager.clear(), firstId)
    assert.equal(new Set([oldId, firstId, secondId]).size, CLEAR.distinctAfterTwo, 'ids are not distinct')
    const archived = fake.archived().slice(from).map((a) => a.id)
    assert.ok(archived.includes(firstId), 'the first fresh session was not archived by the second clear')
    assert.equal(archived.includes(secondId), false)
  })

  test(name('CLR-ST-03', 'restart', 'after clear and a restart, the manager resumes the fresh session chat.json names'), T, async (t) => {
    const { w, fake } = await clearWorld(t)
    const { oldId } = await activated(w)
    const newId = await assertSwitched(w, fake, await w.manager.clear(), oldId)
    await w.close()
    const { w: second } = await clearWorld(t, {}, { root: w.root })
    assert.equal(idOf(await second.activate()), newId)
    assert.equal(second.calls.create.includes(newId), false, 'the fresh session was created again instead of resumed')
  })

  const archiveFailures = [
    [CLEAR.unknownSession, false],
    [CLEAR.otherFailure, true],
  ]
  for (const [errorName, warned] of archiveFailures) {
    test(name('CLR-DT-02', errorName, 'the old manager\'s archiveSession rejecting with ' + errorName + (warned ? ' is logged (warn)' : ' is ignored silently') + ' and does not fail the clear; the fresh session opens and no member is archived'), T, async (t) => {
      // S06: only the old manager is archived, so its own archive is the one that fails.
      const fails = { id: undefined }
      const { w, fake } = await clearWorld(t, { members: CLEAR.members, archiveFails: (id) => (id === fails.id ? errorName : undefined) })
      const { oldId } = await activated(w)
      fails.id = oldId
      const failing = oldId
      const from = w.logs.length
      await assertSwitched(w, fake, await w.manager.clear(), oldId, { retryPending: warned })
      assert.deepEqual(fake.archived().map((a) => a.id), [oldId], 'archived ids')
      // Only warnings naming the failing id are this row's: opening the fresh session may log on its own.
      const warns = w.logs.slice(from).filter((l) => l.name === CLEAR.logger && l.type === CLEAR.warn && l.text.includes(failing))
      if (warned) assert.ok(warns.length > 0, 'no warning names ' + failing)
      else assert.deepEqual(warns, [], 'a warning for an unknown session')
    })
  }
  test(name('CLR-DT-02', 'every archive fails', 'every archive rejecting (not unknown-session) still opens and returns the fresh session'), T, async (t) => {
    const { w, fake } = await clearWorld(t, { members: CLEAR.members, archiveFails: () => CLEAR.otherFailure })
    const { oldId } = await activated(w)
    await assertSwitched(w, fake, await w.manager.clear(), oldId, { retryPending: true })
  })

  for (const omit of Object.values(CLEAR.missing)) {
    test(name('CLR-DT-03', 'without ' + omit, 'a registry without ' + omit + ': clear rejects with a TypeError; the running turn is not cancelled and chat.json is unchanged'), T, async (t) => {
      const { w, fake } = await clearWorld(t, { omit })
      const old = await w.activate()
      const oldId = idOf(old)
      const before = await recordText(w.root)
      assert.equal(JSON.parse(before).sessionId, oldId, 'harness: no record')
      await holdBusy(w, old)
      const cancels = spyAgent(fake, old)
      await assert.rejects(w.manager.clear(), TypeError)
      assert.deepEqual(cancels, [], 'cancelled before refusing')
      assert.equal(old.status, CLEAR.running, 'the running turn stopped')
      assert.equal(await recordText(w.root), before, 'chat.json changed')
      assert.equal(await w.activate(), old, 'the manager changed')
    })
  }
  test(name('CLR-DT-03', 'no registry', 'with no workspace registry composed, clear rejects with a TypeError and chat.json is unchanged'), T, async (t) => {
    const w = await openInproc(t)
    const old = await w.activate()
    const before = await recordText(w.root)
    await assert.rejects(w.manager.clear(), TypeError)
    assert.equal(await recordText(w.root), before)
    assert.equal(await w.activate(), old)
  })

  test(name('CLR-ST-04', 'concurrent clears', 'two clear() calls started together resolve to the same fresh agent; one fresh session created, one record switch, only the old manager archived, once'), T, async (t) => {
    const { w, fake } = await clearWorld(t, { members: CLEAR.members })
    const { oldId } = await activated(w)
    const createdBefore = w.calls.create.length
    const [a, b] = await Promise.all([w.manager.clear(), w.manager.clear()])
    assert.equal(a, b, 'the two clears resolved to different agents')
    const newId = await assertSwitched(w, fake, a, oldId)
    assert.deepEqual(w.calls.create.slice(createdBefore), [newId], 'fresh sessions created')
    assert.deepEqual(fake.archived().map((x) => x.id), [oldId], 'archived ids')
    assert.deepEqual([...new Set(fake.archived().map((x) => x.recorded))], [newId], 'records seen by the archives')
  })

  test(name('CLR-ST-04', 'second clear while opening', 'a second clear() started while the first is still opening the fresh session (agents.create held) joins it: same agent, one fresh session, nothing archived twice'), T, async (t) => {
    const hold = gate()
    const opening = { held: false }
    let oldId
    const faults = { create: async (o, base) => { if (oldId !== undefined && o.sessionId !== oldId) { opening.held = true; await hold.wait() } return base(o) } }
    const { w, fake } = await clearWorld(t, { members: CLEAR.members }, { faults })
    oldId = (await activated(w)).oldId
    const createdBefore = w.calls.create.length
    const first = w.manager.clear()
    await eventually(() => opening.held)
    const archivedBefore = fake.archived().length
    let settled = false
    const second = w.manager.clear().finally(() => { settled = true })
    await sleep(INPROC.wait.quietMs)
    assert.equal(settled, false, 'the second clear settled while the first was opening')
    hold.open()
    const [a, b] = await Promise.all([first, second])
    assert.equal(a, b, 'the second clear did not join the first')
    const newId = await assertSwitched(w, fake, a, oldId)
    assert.deepEqual(w.calls.create.slice(createdBefore), [newId], 'fresh sessions created')
    assert.equal(fake.archived().length, archivedBefore, 'the second clear archived again')
  })

  for (const entry of ['activate', 'activateAttached']) {
    test(name('CLR-ST-05', entry, entry + '() requested while the switch is in progress waits for it and returns the fresh session, never the old one'), T, async (t) => {
      const { w, fake } = await clearWorld(t, { members: CLEAR.members })
      const { oldId } = await activated(w)
      const hold = gate()
      fake.archiveHold = hold.wait()
      const clearing = w.manager.clear()
      await eventually(() => fake.archived().length > 0)
      let settled = false
      const activation = w.manager[entry]().finally(() => { settled = true })
      await sleep(INPROC.wait.quietMs)
      assert.equal(settled, false, entry + ' resolved during the switch')
      hold.open()
      const [fresh, got] = await Promise.all([clearing, activation])
      assert.equal(got, fresh, entry + ' did not return the fresh session')
      assert.notEqual(idOf(got), oldId)
      await assertSwitched(w, fake, fresh, oldId)
    })
  }

  test(name('CLR-ST-06', 'onChange', 'sessionId() listeners hear undefined after the switch and then the new id once attached; never the old id again'), T, async (t) => {
    const { w, fake } = await clearWorld(t)
    const { oldId } = await activated(w)
    assert.equal(w.manager.sessionId(), oldId, 'harness: sessionId() before clear')
    const heard = []
    t.after(w.manager.onChange((id) => heard.push(id)))
    const newId = await assertSwitched(w, fake, await w.manager.clear(), oldId)
    const lastUndefined = heard.lastIndexOf(undefined)
    assert.ok(lastUndefined >= 0, 'no undefined heard: ' + JSON.stringify(heard))
    assert.ok(heard.indexOf(newId) > lastUndefined, 'the new id was not heard after undefined: ' + JSON.stringify(heard))
    assert.equal(heard.at(-1), newId)
    assert.equal(heard.includes(oldId), false, 'the old id was announced again')
  })

  test(name('CLR-ST-07', 'after close', 'after close(), clear rejects with ManagerSessionError chat-unavailable; nothing is archived and chat.json is unchanged'), T, async (t) => {
    const { w, fake } = await clearWorld(t)
    await activated(w)
    const before = await recordText(w.root)
    w.manager.close()
    await assert.rejects(w.manager.clear(), (e) => e?.name === CLEAR.sessionError && e?.code === CLEAR.unavailable)
    assert.equal(await recordText(w.root), before)
    assert.equal(fake.archived().length, 0, 'archived after close')
  })
}

// ================================================================== service manager.clearSession()
const agentOf = (id) => ({ id, session: { id } })
/** The service over an installed loader and a bound session port; `port.clearImpl` is replaceable per case. */
async function serviceWorld(t, registration = CLEAR.kind) {
  const tmp = await realpath(os.tmpdir())
  const home = await mkdtemp(path.join(tmp, CLEAR.service.home))
  t.after(async () => {
    assert.ok(path.dirname(home) === tmp && path.basename(home).startsWith(CLEAR.service.home), 'refusing to remove ' + home)
    await rm(home, { recursive: true, force: true })
  })
  const { createManagerService } = await coreModule(INPROC.modules.service)
  const { createDirectChannels } = await coreModule(path.resolve(import.meta.dirname, '../../src/wake-queue/channels.js'))
  const host = await callerHost(t)
  host.ctx.provide(INPROC.services.profileContext, { home })
  const channels = createDirectChannels(host.ctx)
  const discard = t.mock.fn()
  const service = createManagerService(host.ctx, { channels, queue: { discard } })
  host.publish({ manager: service.manager, directChannels: channels.service })
  const row = await host.load(CLEAR.adapter)
  const manager = row.instance.manager
  const unregister = row.instance.directChannels.registerAdapter(registration)
  // F02: a cold row of the removed mail triage is a journal trace only; Clear never settles or rewrites it.
  const mail = { pluginId: NOTICE_WORLD.mail.pluginId, dedupeKey: NOTICE_WORLD.mail.pluginId + ':cold', text: 'cold', state: NOTICE_WORLD.state.pending }
  const journal = path.join(home, NOTICE_WORLD.journal)
  await fs.promises.writeFile(journal, JSON.stringify(mail) + '\n')
  await service.start()
  const port = { calls: { clear: 0 }, current: agentOf(CLEAR.service.oldId), clearImpl: async () => agentOf(CLEAR.service.newId) }
  service.bind({
    activate: async () => port.current,
    activateAttached: async () => port.current,
    async clear({ around }) {
      port.calls.clear += 1
      await around(async () => { port.current = await port.clearImpl() })
      return port.current
    },
    sessionId: () => port.current.id,
  })
  t.after(() => service.close())
  /** The journal lines naming the mail row's key (the seeded line alone while nothing settles it). */
  const mailLines = async () => (await readFile(journal, CLEAR.encoding)).split('\n').filter((line) => line.includes(mail.dedupeKey))
  const snapshot = async () => ({ id: manager.sessionId(), clears: port.calls.clear, discards: discard.mock.callCount(),
    journal: await readFile(journal, CLEAR.encoding) })
  return { service, manager, host, port, snapshot, mailLines, mailLine: JSON.stringify(mail), unregister }
}
const closedAs = (member) => (e) => e?.name === CLEAR.service.errorName && e?.code === CLEAR.service.closed && e?.member === member

/** Whether `agent` holds `text` in its session events or its inbox. */
function holds(agent, text) {
  const inbox = [...(agent.inbox?.nextTurn ?? []), ...(agent.inbox?.nextStep ?? [])]
  return JSON.stringify(agent.session.snapshotEvents()).includes(text) || JSON.stringify(inbox).includes(text)
}

function registerServiceClear() {
  // No originating-kind port exists on the shared manager. A real, registered
  // adapter still cannot clear it. The owner uses the separate composition port.
  test('CLR-AUTH public reset cannot invoke the private owner path', async (t) => {
    const { service, manager, snapshot } = await serviceWorld(t)
    service.markReady()
    const before = await snapshot()
    assert.notEqual(service.clearSession, manager.clearSession)
    await assert.rejects(manager.clearSession(), { code: CLEAR.invalid })
    await assert.rejects(manager.clearSession({ authorize: () => true }), { code: CLEAR.invalid })
    assert.deepEqual(await snapshot(), before, 'never entered cancellation/archive or changed mail or queue')
    assert.equal(await service.clearSession(), CLEAR.service.newId)
  })

  test('CLR-AUTH caller matrix and registration loss while waiting for readiness', async (t) => {
    const { host, service, manager, snapshot, unregister } = await serviceWorld(t)
    const calls = await rejectedCalls(t, host, CLEAR.adapter, 'manager', service.manager, 'clearSession')
    const other = await host.load(CLEAR.adapter)
    calls.sibling = () => other.instance.manager.clearSession()
    const before = await snapshot()
    const waiting = manager.clearSession()
    unregister()
    service.markReady()
    await assert.rejects(waiting, { code: CLEAR.invalid })
    for (const [label, call] of Object.entries(calls)) await assert.rejects(call, { code: CLEAR.invalid }, label)
    assert.deepEqual(await snapshot(), before)
  })

  // F02 (DESIGN §41.3): Clear no longer settles cold mail. Before, during and after the switch, whether it succeeds
  // or fails, the journal's mail row is exactly the seeded line and nothing about its key is appended.
  for (const succeeds of [false, true]) test('F02-CLR-ST-01 Clear leaves a cold mail journal row untouched: switch ' + (succeeds ? 'succeeds' : 'fails'), async (t) => {
    const { service, port, mailLines, mailLine } = await serviceWorld(t)
    service.markReady()
    assert.equal(typeof service.manager.mailWakeStatus, 'undefined')
    const failure = new Error('switch failed')
    port.clearImpl = async () => {
      assert.deepEqual(await mailLines(), [mailLine], 'mail changed before switching')
      if (!succeeds) throw failure
      return agentOf(CLEAR.service.newId)
    }
    if (succeeds) assert.equal(await service.clearSession(), CLEAR.service.newId)
    else await assert.rejects(service.clearSession(), failure)
    assert.equal(port.calls.clear, 1)
    assert.deepEqual(await mailLines(), [mailLine], 'Clear settled or rewrote the mail row')
  })

  // Track effect instances, not just ids: the same durable id can span many scopes.
  async function generations(t) {
    const retired = gate()
    const { w } = await clearWorld(t, {}, { service: true, onUnpublished: retired.open })
    const manager = await publicManager(w, CLEAR.adapter)
    const ensure = () => manager.ensureSession()
    const id = await ensure()
    const temp = recordPath(w.root) + CLEAR.record.tempSuffix
    fs.mkdirSync(temp)
    const effects = new Set()
    const calls = []
    function add(label, setup) {
      return manager.registerSetup(CLEAR.adapter, (ctx, live) => {
        const token = { label, id: idOf(live) }
        calls.push(label)
        ctx.effect(() => {
          effects.add(token)
          return () => { effects.delete(token) }
        })
        return setup?.(ctx)
      })
    }
    const fail = () => assert.rejects(w.service.clearSession(), { code: CLEAR.record.blocked })
    const check = (...labels) => assert.deepEqual([...effects].map(e => e.label), labels)
    const reset = () => { fs.rmdirSync(temp); return w.service.clearSession() }
    return { w, reset, add, ensure, id, effects, calls, fail, check, retired, temp }
  }

  for (const success of [false, true]) {
    test(name('CLR-GEN', 'R6-01', success ? 'I1 exclusive handoff' : 'I0 failed write leaves ownership untouched'), T, async t => {
      const { w, add, id, ensure, fail, reset, effects, calls } = await generations(t)
      const hold = gate()
      w.defer(hold.open)
      const log = []
      let locked = false
      add('exclusive', ctx => {
        ctx.effect(() => {
          if (locked) throw failure(CLEAR.otherFailure)
          locked = true
          log.push('acquire')
          return async () => {
            log.push('disposing')
            await hold.wait()
            locked = false
            log.push('release')
          }
        })
      })
      add('other')
      assert.ok(await eventually(() => locked && effects.size === 2))
      const original = [...effects]
      if (!success) {
        await fail()
        assert.equal(w.manager.sessionId(), id)
        assert.equal(await ensure(), id)
        assert.deepEqual(log, ['acquire'])
        assert.equal(locked, true)
        assert.deepEqual(calls, ['exclusive', 'other'])
        assert.ok(original.every(token => effects.has(token)))
        return
      }
      const next = await reset()
      assert.deepEqual(log, ['acquire', 'disposing'])
      assert.deepEqual(calls, ['exclusive', 'other', 'other'])
      hold.open()
      assert.ok(await eventually(() => effects.size === 2))
      assert.deepEqual(log, ['acquire', 'disposing', 'release', 'acquire'])
      assert.equal(locked, true)
      assert.notEqual(await w.service.clearSession(), next)
    })
  }

  for (const withdraw of [true, false]) {
    test(name('CLR-GEN', 'R6-02', withdraw ? 'I2 withdrawal releases activation' : 'I2 retirement releases activation'), T, async t => {
      const { w } = await clearWorld(t, {}, { service: true })
      const manager = await publicManager(w, CLEAR.adapter)
      const hold = gate()
      w.defer(hold.open)
      let cleaned = 0
      let started = false
      let active = 0
      const remove = manager.registerSetup(CLEAR.adapter, async ctx => {
        if (started) return
        started = true
        ctx.effect(() => { active++; return () => { active-- } })
        await hold.wait()
        return () => { cleaned++ }
      })
      const others = []
      manager.registerSetup(CLEAR.adapter, (_, live) => { others.push(idOf(live)) })
      const opening = manager.ensureSession()
      assert.ok(await eventually(() => started))
      const outcome = withdraw ? (remove(), opening) : Promise.all([assert.rejects(opening), w.service.clearSession()]).then(([, id]) => id)
      const id = await Promise.race([outcome, sleep(INPROC.wait.quietMs)])
      assert.ok(id)
      assert.deepEqual(others, [id])
      const next = await w.service.clearSession()
      assert.deepEqual(others, [id, next])
      hold.open()
      assert.ok(await eventually(() => cleaned === 1))
      assert.equal(active, 0)
    })
  }

  for (const fails of [true, false]) {
    test(name('CLR-COMMIT', fails ? 'I0 rejected rename' : 'atomic switch', 'stop before write, destructive steps only after commit'), T, async t => {
      const retired = []
      const { w, fake } = await clearWorld(t, {}, { service: true, onUnpublished: () => retired.push(w.manager.sessionId()) })
      const { old, oldId } = await activated(w)
      const manager = await publicManager(w, CLEAR.adapter)
      const acquired = []
      const disposed = []
      manager.registerSetup(CLEAR.adapter, (ctx, live) => {
        ctx.effect(() => {
          acquired.push(idOf(live))
          return () => { disposed.push(idOf(live)) }
        })
      })
      assert.ok(await eventually(() => acquired.length))
      await holdBusy(w, old)
      const cancels = spyAgent(fake, old)
      const error = failure(CLEAR.otherFailure)
      const rename = fs.promises.rename
      const snapshots = []
      const snapshot = () => ({ published: w.manager.sessionId(), owned: w.manager.ownsSession(oldId),
        scopes: w.setupScopes.length, retired: retired.length, disposed: [...disposed], acquired: [...acquired],
        cancelled: [...cancels], idle: fake.order.some(o => o.step === S.idle), archives: fake.archived().length })
      const intact = { published: oldId, owned: true, scopes: 1, retired: 0, disposed: [], acquired: [oldId],
        cancelled: [CLEAR.stop], idle: true, archives: 0 }
      let second, write
      // S06: a switch may write chat.json again after it committed (its retry list); only the switching write is
      // observed, and any write while it is still in flight is interleaved.
      let switched = false
      const mock = t.mock.method(fs.promises, 'rename', async (from, to) => {
        if (to !== recordPath(w.root) || switched) return rename(from, to)
        assert.equal(snapshots.length, 0, 'interleaved record writes')
        snapshots.push(snapshot())
        if (fails) { switched = true; throw error }
        await rename(from, to)
        // Disk has switched, but the rename promise has not yet released its caller.
        snapshots.push(snapshot())
        second = w.manager.clear()
        await assert.rejects(write(), { code: CLEAR.unavailable })
        switched = true
      })
      syncBuiltinESMExports()
      let fresh
      try {
        if (fails) await assert.rejects(w.manager.clear(), e => e === error)
        else fresh = await w.manager.clear({ around(work) { write = work; return work() } })
      } finally {
        mock.mock.restore()
        syncBuiltinESMExports()
      }
      assert.deepEqual(snapshots, fails ? [intact] : [intact, intact])
      if (fails) {
        assert.equal(await recordedId(w.root), oldId)
        assert.equal(await w.manager.activateAttached(), old)
        assert.deepEqual(snapshot(), intact)
        fresh = await w.manager.clear()
      } else assert.equal(await second, fresh)
      await assertSwitched(w, fake, fresh, oldId)
      assert.equal(retired.length, 1)
      assert.deepEqual(disposed, [oldId])
      assert.deepEqual(acquired, [oldId, idOf(fresh)])
    })
  }

  test(name('CLR-COMMIT', 'stale writer', 'an outgoing scope cannot reuse its switch at unpublication'), T, async t => {
    let write, late
    const { w } = await clearWorld(t, {}, { onUnpublished() {
      if (!late) late = assert.rejects(write(), { code: CLEAR.unavailable })
    } })
    const { oldId } = await activated(w)
    const fresh = await w.manager.clear({ around(work) { write = work; return work() } })
    await late
    assert.notEqual(idOf(fresh), oldId)
    assert.equal(await recordedId(w.root), idOf(fresh))
  })

  test(name('CLR-GEN', 'R4-01', 'post-rejection registration stays live exactly once'), T, async t => {
    const { fail, ensure, add, check, calls } = await generations(t)
    await fail()
    add('late')
    await ensure()
    await ensure()
    assert.ok(await eventually(() => calls.length))
    check('late')
    assert.deepEqual(calls, ['late'])
  })

  for (const release of ['unpublish', 'published', 'second failure']) {
    test(name('CLR-GEN', release, 'R5-01 suspended setup loses only its retired effect'), T, async t => {
      const { w, add, ensure, fail, reset, check, retired, effects, calls } = await generations(t)
      const hold = gate()
      w.defer(hold.open)
      let cleaned = false
      add('stable')
      add('held', async () => {
        if (calls.length === 2) {
          await hold.wait()
          return () => { cleaned = true }
        }
      })
      assert.ok(await eventually(() => effects.size === 2))
      const old = [...effects]
      await fail()
      if (release === 'second failure') await fail()
      await ensure()
      assert.ok(old.every(token => effects.has(token)))
      assert.deepEqual(calls, ['stable', 'held'])
      assert.equal(cleaned, false)
      const switching = reset()
      await retired.wait()
      if (release === 'unpublish') hold.open()
      await switching
      hold.open()
      check('stable', 'held')
      assert.ok(old.every(token => !effects.has(token)))
      assert.ok(await eventually(() => cleaned))
      check('stable', 'held')
    })
  }

  test(name('CLR-GEN', 'R5-02', 'reentrant addition runs once in order; withdrawn setup never reruns'), T, async t => {
    const { add, reset, fail, check, calls } = await generations(t)
    let withdraw
    add('first', () => {
      if (calls.length > 1) {
        add('last')
        withdraw()
      }
    })
    add('middle')
    withdraw = add('removed')
    assert.ok(await eventually(() => calls.length === 3))
    await fail()
    check('first', 'middle', 'removed')
    await reset()
    assert.deepEqual(calls, ['first', 'middle', 'removed', 'first', 'middle', 'last'])
    check('first', 'middle', 'last')
  })

  test(name('CLR-GEN', 'fan-in', 'concurrent ensures share one composition then success retires it'), T, async t => {
    const { w, id, add, ensure, fail, check, calls, effects, reset } = await generations(t)
    add('one')
    add('two')
    assert.ok(await eventually(() => effects.size === 2))
    await fail()
    const ids = await Promise.all(Array.from({ length: CLEAR.record.retries }, ensure))
    assert.deepEqual(ids, ids.map(() => id))
    assert.equal(w.setupScopes.length, 1)
    assert.deepEqual(calls, ['one', 'two'])
    check('one', 'two')
    const next = await reset()
    assert.equal(w.setupScopes.length, 2)
    assert.deepEqual(calls, ['one', 'two', 'one', 'two'])
    check('one', 'two')
    assert.notEqual(next, id)
    check('one', 'two')
    assert.deepEqual([...effects].map(e => e.id), [next, next])
  })

  for (const action of ['throw', 'close']) {
    test(name('CLR-GEN', action, 'a failed contribution is isolated; shutdown aborts publication'), T, async t => {
      const { w, add, ensure, fail, reset, check, calls, id } = await generations(t)
      add('first', () => {
        if (calls.length === 1) return
        if (action === 'throw') throw failure(CLEAR.otherFailure)
        w.service.close()
        w.manager.close()
      })
      add('second')
      assert.ok(await eventually(() => calls.length === 2))
      await fail()
      assert.equal(await ensure(), id)
      check('first', 'second')
      if (action === 'close') {
        await assert.rejects(reset())
        check()
        assert.equal(w.manager.sessionId(), undefined)
      } else {
        assert.equal(await reset(), await ensure())
        check('second')
        assert.ok(w.logs.some(l => l.type === CLEAR.warn && l.text.includes(CLEAR.adapter)))
      }
    })
  }

  test(name('CLR-GEN', 'reentrant fiber', 'registration during scope creation has one live mount'), T, async t => {
    const { w, retired, add, reset, fail, ensure, check, calls } = await generations(t)
    await fail()
    const switching = reset()
    await retired.wait()
    add('pending')
    // Reenter synchronously at fiber creation, before the first setup callback can run.
    let armed = true
    const off = w.ctx.on('internal/plugin', fiber => {
      if (!armed || fiber.uid == null) return
      armed = false
      add('nested')
    }, { global: true })
    w.defer(off)
    await switching
    await ensure()
    assert.deepEqual(calls, ['pending', 'nested'])
    check('pending', 'nested')
  })

  test(name('CLR-SVC-ST-05', 'failed record switch', 'a setup registered after rejection mounts once on the survivor and once on the next manager'), T, async (t) => {
    const { w } = await clearWorld(t, {}, { service: true })
    const manager = await publicManager(w, CLEAR.adapter)
    const original = await manager.ensureSession()
    const temp = recordPath(w.root) + CLEAR.record.tempSuffix
    fs.mkdirSync(temp)
    await assert.rejects(w.service.clearSession(), { code: CLEAR.record.blocked })
    assert.equal(await recordedId(w.root), original)
    const mounts = []
    manager.registerSetup(CLEAR.adapter, (_, live) => { mounts.push(idOf(live)) })
    for (let attempt = 0; attempt < CLEAR.record.retries; attempt++) {
      assert.equal(await manager.ensureSession(), original)
      assert.equal(manager.sessionId(), original)
    }
    await eventually(() => mounts.length)
    assert.deepEqual(mounts, [original])
    fs.rmdirSync(temp)
    const fresh = await w.service.clearSession()
    assert.notEqual(fresh, original)
    assert.equal(await manager.ensureSession(), fresh)
    assert.equal(manager.sessionId(), fresh)
    assert.deepEqual(mounts, [original, fresh])
  })

  test(name('CLR-SVC-ST-03', 'retired scope', 'a late setup during archive mounts only on the new manager'), T, async (t) => {
    const { w, fake } = await clearWorld(t, {}, { service: true })
    const manager = await publicManager(w, CLEAR.adapter)
    const oldId = await manager.ensureSession()
    const hold = gate()
    fake.archiveHold = hold.wait()
    const mounts = []
    const clearing = w.service.clearSession()
    try {
      assert.ok(await eventually(() => fake.archived().length))
      assert.equal(w.manager.ownsSession(oldId), false)
      assert.equal(manager.sessionId(), undefined)
      manager.registerSetup(CLEAR.adapter, (_, live) => { mounts.push(idOf(live)) })
      await sleep(INPROC.wait.quietMs)
      assert.deepEqual(mounts, [])
    } finally { hold.open() }
    const fresh = await clearing
    assert.notEqual(fresh, oldId)
    assert.deepEqual(mounts, [fresh])
  })

  test(name('CLR-SVC-ST-04', 'held attach', 'private reset waits for authenticated workspace attachment and preserves the fresh id'), T, async (t) => {
    const { w, fake } = await clearWorld(t, {}, { service: true })
    const manager = await publicManager(w, CLEAR.adapter)
    const hold = gate()
    const attach = fake.workspace.attachSession
    let first
    fake.workspace.attachSession = async (id) => {
      first ??= id
      if (id === first) await hold.wait()
      return attach(id)
    }
    const ensuring = manager.ensureSession().then((id) => ({ id, current: manager.sessionId(), owned: w.manager.ownsSession(id) }))
    assert.ok(await eventually(() => first !== undefined))
    const clearing = w.service.clearSession()
    await sleep(INPROC.wait.quietMs)
    const whileHeld = await recordedId(w.root)
    hold.open()
    const [result, fresh] = await Promise.all([ensuring, clearing])
    assert.deepEqual(result, { id: first, current: first, owned: true }, 'ensure must complete before retirement')
    assert.equal(whileHeld, first)
    assert.notEqual(fresh, first)
    assert.equal(manager.sessionId(), fresh)
    assert.equal(await recordedId(w.root), fresh)
    assert.deepEqual(fake.attached(), [first, fresh])
    assert.equal(await manager.ensureSession(), fresh)
  })

  test(name('CLR-SVC-ST-02', 'notify switched away', 'a notice queued while clear stops the old manager reaches the NEW session, never the old one'), T, async (t) => {
    const { w, fake } = await clearWorld(t, { members: CLEAR.members }, { service: true })
    const N = CLEAR.service.notice
    const manager = await publicManager(w, N.pluginId)
    const notify = (row) => manager.notify({ pluginId: N.pluginId, dedupeKey: N.key + row, text: N.text + row, wake: true })
    const old = await w.manager.activateAttached()
    // Notify queues, it no longer activates or holds a session flush. Hold the actual
    // stop/idle barrier while dispatch is paused and before the session record moves.
    const busy = busyOn(N.text + N.first)
    w.state.onRequest = busy.onRequest
    w.defer(() => busy.release())
    await notify(N.first)
    await busy.reached
    assert.ok(holds(old, N.text + N.first))
    const hold = gate()
    w.defer(hold.open)
    const cancels = spyAgent(fake, old, hold.wait())
    let cleared = false
    const clearing = w.service.clearSession().finally(() => { cleared = true })
    assert.ok(await eventually(() => cancels.length))
    assert.equal(cleared, false, 'harness: clearSession did not wait for the turn started by the first notice')
    assert.equal(w.manager.sessionId(), idOf(old), 'harness: the manager switched while its idle barrier was held')
    const raced = notify(N.raced)
    assert.deepEqual(await raced, { status: 'queued' })
    assert.equal(cleared, false)
    assert.equal(holds(old, N.text + N.raced), false)
    hold.open()
    const newId = await clearing
    assert.notEqual(newId, idOf(old))
    const fresh = await w.manager.activate()
    assert.equal(idOf(fresh), newId)
    assert.ok(await eventually(() => holds(fresh, N.text + N.raced)), 'the raced notice did not reach the new session')
    assert.equal(holds(old, N.text + N.raced), false, 'the raced notice was accepted into the old session')
  })

  test(name('CLR-SVC-ST-01', 'gate', 'clearSession waits for markReady before calling session.clear, then resolves to the fresh live agent id'), T, async (t) => {
    const { service, port } = await serviceWorld(t)
    let settled = false
    const clearing = service.clearSession().finally(() => { settled = true })
    await sleep(INPROC.wait.quietMs)
    assert.equal(port.calls.clear, 0, 'session.clear ran before markReady')
    assert.equal(settled, false, 'clearSession settled before markReady')
    service.markReady()
    assert.equal(await clearing, CLEAR.service.newId)
    assert.equal(port.calls.clear, 1)
  })
  test(name('CLR-SVC-EP-01', 'ready', 'after markReady, clearSession resolves to the id of the live agent session.clear returned'), T, async (t) => {
    const { service, port } = await serviceWorld(t)
    service.markReady()
    assert.equal(await service.clearSession(), CLEAR.service.newId)
    assert.equal(port.calls.clear, 1)
  })
  test(name('CLR-SVC-DT-01', 'closed before', 'after close(), clearSession rejects ExtensionError closed naming manager.clearSession; session.clear never runs'), T, async (t) => {
    const { service, port } = await serviceWorld(t)
    service.markReady()
    service.close()
    await assert.rejects(service.clearSession(), closedAs(CLEAR.service.clear))
    assert.equal(port.calls.clear, 0)
  })
  test(name('CLR-SVC-DT-01', 'pending before ready', 'close while clearSession and ensureSession wait for ready: each is rejected closed naming its own member'), T, async (t) => {
    const { service, port, manager } = await serviceWorld(t)
    const clearing = service.clearSession()
    const ensuring = manager.ensureSession()
    await sleep(INPROC.wait.quietMs)
    service.close()
    await assert.rejects(clearing, closedAs(CLEAR.service.clear))
    await assert.rejects(ensuring, closedAs(CLEAR.service.ensure))
    assert.equal(port.calls.clear, 0)
  })
  test(name('CLR-SVC-DT-01', 'pending in clear', 'close while session.clear is in flight: the pending clearSession is rejected closed naming manager.clearSession'), T, async (t) => {
    const { service, port } = await serviceWorld(t)
    const hold = gate()
    port.clearImpl = async () => { await hold.wait(); return agentOf(CLEAR.service.newId) }
    service.markReady()
    const clearing = service.clearSession()
    await eventually(() => port.calls.clear === 1)
    service.close()
    await assert.rejects(clearing, closedAs(CLEAR.service.clear))
    hold.open()
  })
}
