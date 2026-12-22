/**
 * Required task start, the main row half (src/main/index.js): core holds one task port, registered through
 * `fishballInstance.taskPort.register(port)`, and every target's start tools ask that holder on each call
 * (`bridgeOptions.taskStart`). Requirements (the user, 2026-12-16):
 *   M1 no port held: `session_start` (the one guarded start since Watchdog's removal, PS1-ADVISOR) is refused
 *      `board-not-loaded` and call nothing (no connector start, no cleanup);
 *   M2 a port held: `check` runs, then the start reaches the connector, then `attach`, for each start tool;
 *   M3 `register` returns a function that withdraws the port. A second `register` while one is held throws a
 *      `TypeError` and registers nothing: the first port stays. After a withdrawal the holder is empty again (M1),
 *      a new port can be registered, and the earlier registration's function no longer removes anything.
 * Techniques: EP over the guarded start tools (contracts `TASK_START.tools`); state transitions of the holder
 * (empty → held → second register refused → withdrawn → held by another). Level: core's real main row booted in an
 * in-process DSH (manager/ptc-host.mjs) with core's link swapped for the wire area's scripted link
 * (support/link-swap.mjs), one target added through `fishballInstance.ui.targets`, the port reached through a
 * real loaded caller row. Written by the implementing agent, at the user's request.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { SEAM_TARGETS, UI_SEAM } from 'fishball-shared/ui-seam'
import { TASK_START } from '../contracts/constants.js'
import { ManagerHostWorld, sdkMissing } from './manager/ptc-host.mjs'
import { installLoader, loadCaller } from './manager/traced-receiver.mjs'
import { importWithLink } from './support/link-swap.mjs'
import { linkScope } from './wire/running-sessions-link.mjs'

const ID = 'TASKSTART-MAIN'
const MAIN_ROW = path.join(import.meta.dirname, '..', 'src', 'main', 'index.js')
const SCRIPTED = path.join(import.meta.dirname, 'wire', 'running-sessions-link.mjs')
const START_TOOLS = Object.freeze(Object.values(TASK_START.tools))
const WATCHED = Object.freeze([...START_TOOLS, ...TASK_START.cleanup])
const FIXTURE = Object.freeze({
  tempPrefix: 'fbtest-task-port-',
  caller: 'fbtest-taskboard',
  plugin: 'fbtest-taskboard',
  url: 'https://b.example/api/agent/mcp',
  session: 'fbtest-session-11',
  binding: 'fbtest-binding-1',
  task: Object.freeze({ taskId: 't1', stepId: 's1' }),
  startArgs: Object.freeze({ title: 'T' }),
  timeoutMs: 60_000,
})
// The link's credential store, never asked by a scripted link that does not dial (as the runtime rows stub it).
const CREDENTIALS = Object.freeze({ async resolve() {}, async unset() {}, async readRecord() {}, async deleteRecord() {}, async modifyRecord() {} })

/** A fake task port recording each call, by `name`, into the world's shared order log. */
function fakePort(log, name) {
  const port = {
    calls: { check: [], attach: [] },
    async check(args) { port.calls.check.push(structuredClone(args)); log.push(name + ':check'); return { ok: true } },
    async attach(args) { port.calls.attach.push(structuredClone(args)); log.push(name + ':attach'); return { ok: true, bindingId: FIXTURE.binding } },
  }
  return port
}

/** Core's main row (link swapped) mounted with one added target whose scripted link is connected. */
class TaskPortWorld extends ManagerHostWorld {
  static tempPrefix = FIXTURE.tempPrefix

  async open() {
    await super.open()
    this.main = await importWithLink(MAIN_ROW, SCRIPTED)
  }

  async mount({ ctx }) {
    Object.assign(ctx.get('credentials'), CREDENTIALS)
    await installLoader(ctx)
    await ctx.plugin(this.main, {}).await()
    const { instance } = await loadCaller(ctx, FIXTURE.caller)
    const targets = instance[UI_SEAM.member][SEAM_TARGETS.member]
    const links = []
    const added = await linkScope.run({ links }, () => targets.add(FIXTURE.url))
    assert.equal(added?.ok, true, JSON.stringify(added))
    assert.equal(links.length, 1, 'the added target made its link through the scripted module')
    const [scripted] = links
    const log = []
    scripted.link.tools = () => START_TOOLS.map((name) => ({ name, inputSchema: { type: 'object', properties: {} } }))
    scripted.link.callTool = async (name, args) => {
      if (WATCHED.includes(name)) log.push('connector:' + name + ':' + JSON.stringify(args))
      return START_TOOLS.includes(name) ? { ok: true, sessionId: FIXTURE.session } : { ok: true }
    }
    scripted.connect()
    const view = targets.list().targets.find((target) => target.targetId === added.targetId)
    assert.ok(view, 'the added target is listed')
    const start = (tool, args = { ...FIXTURE.startArgs, ...FIXTURE.task }) => instance.bridge(FIXTURE.plugin, [tool], { targetId: added.targetId }).call(tool, args)
    return { taskPort: instance.taskPort, log, start, target: { targetId: added.targetId, endpointEpoch: view.endpointEpoch } }
  }
}

const withWorld = (t, scenario) => TaskPortWorld.run(t, ({ boot }) => boot(scenario))
const options = { skip: sdkMissing, timeout: FIXTURE.timeoutMs }

/** M1's oracle: every start tool is refused board-not-loaded and nothing at all is logged. */
async function expectNotLoaded(world, label) {
  for (const tool of START_TOOLS) {
    const result = await world.start(tool)
    assert.equal(result?.ok, false, label + ' ' + tool + ': ' + JSON.stringify(result))
    assert.equal(result.code, TASK_START.refusal.boardNotLoaded, label + ' ' + tool)
  }
  assert.deepEqual(world.log, [], label + ': nothing was called')
}

/** M2's oracle for `port` (named `name`): per start tool, check, then the connector start, then attach. */
async function expectAttached(world, port, name) {
  for (const tool of START_TOOLS) {
    world.log.length = 0
    const before = { check: port.calls.check.length, attach: port.calls.attach.length }
    const result = await world.start(tool)
    assert.equal(result?.ok, true, tool + ': ' + JSON.stringify(result))
    assert.equal(result.sessionId, FIXTURE.session)
    assert.deepEqual(world.log, [name + ':check', 'connector:' + tool + ':' + JSON.stringify(FIXTURE.startArgs), name + ':attach'], tool + ': check, start, attach')
    assert.deepEqual(port.calls.check.slice(before.check), [FIXTURE.task])
    assert.deepEqual(port.calls.attach.slice(before.attach), [{ ...FIXTURE.task, ...world.target, sessionId: FIXTURE.session }])
  }
  world.log.length = 0
}

caseTest(ID, 'M1 EP', 'no port held: both start tools are refused board-not-loaded and call nothing', options, (t) => withWorld(t, async (world) => {
  assert.equal(typeof world.taskPort?.register, 'function', 'fishballInstance.taskPort.register is offered')
  await expectNotLoaded(world, 'no port')
}))

caseTest(ID, 'M2 EP', 'a port held: check runs, then the start, then attach, for both start tools', options, (t) => withWorld(t, async (world) => {
  // Registered after the target and its façade exist: the port is looked up per call, not captured.
  const port = fakePort(world.log, 'A')
  const withdraw = world.taskPort.register(port)
  assert.equal(typeof withdraw, 'function', 'register returns the withdrawal')
  await expectAttached(world, port, 'A')
}))

caseTest(ID, 'M3 ST', 'one port: a second register throws TypeError and the first stays; withdrawal empties the holder', options, (t) => withWorld(t, async (world) => {
  const a = fakePort(world.log, 'A')
  const b = fakePort(world.log, 'B')
  const withdrawA = world.taskPort.register(a)
  assert.throws(() => world.taskPort.register(b), TypeError, 'a second port is refused')
  await expectAttached(world, a, 'A')
  assert.deepEqual(b.calls, { check: [], attach: [] }, 'the refused port was never registered')

  withdrawA()
  await expectNotLoaded(world, 'withdrawn')
  withdrawA()
  await expectNotLoaded(world, 'withdrawn twice')

  const withdrawB = world.taskPort.register(b)
  // The earlier registration's withdrawal does not reach a port registered after it.
  withdrawA()
  await expectAttached(world, b, 'B')
  assert.equal(a.calls.check.length, START_TOOLS.length, 'the withdrawn port is not asked again')
  withdrawB()
  await expectNotLoaded(world, 'both withdrawn')
}))
