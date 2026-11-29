/**
 * The Fishball tab's update-status poll (client.fishball.js, unread): after Check for updates,
 * Update to x.y.z or Update all, the tab re-reads GET plugins/updates every pollMs while the last
 * answer reports checking:true or job.running:true, whether the document is visible or hidden, and
 * the status line leaves "Checking for updates…" / the progress text at the first read reporting the
 * work finished. Nothing running: no reads. A failed read keeps the line and the poll. Unmount stops
 * it. Successful answers apply in request order: a read sent before the click that resolves after
 * the click's answer is not applied; a failed read never drops the click's status; a refusal is shown.
 * The instance-status poll (TR-POLL, none while hidden) is not this poll and is not tested here.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | CPU-POLL-REG | regression | hidden; POST check {checking, rows {}, job null}; GET {checking false, rows {}, job null, checkedAt} | within 2 pollMs the line says updates.none, not "Checking for updates…" |
 * | CPU-POLL-CHECK | state transition idle → checking → done; decision table visibility × outcome; BVA completing read 1 / 3 | visible, hidden × empty / one update / up to date / failed job item | "Checking for updates…" until the completing read, then the outcome, then no reads |
 * | CPU-POLL-JOB | state transition idle → job running → failed / staged; decision table action × visibility × outcome; BVA completing read 1 / 3 | Update to / Update all × visible, hidden × failed / staged | progress until the completing read, then Update failed / Restart needed, then no reads |
 * | CPU-POLL-IDLE | EP over "nothing runs" × visibility | idle; staged (restart); staged (next start); finished failed job | no GET plugins/updates over several pollMs |
 * | CPU-POLL-ERR | EP over read failures × visibility | network error; HTTP 500; {ok:false} during a check | the line stays "Checking…", reads go on; the next successful done read clears it |
 * | CPU-POLL-UNMOUNT | state transition running → unmounted × visibility | checking; unmount | no reads after unmount |
 * | CPU-POLL-ORDER | state transition over request order (decision table over the late answer) | opening read held past the click's checking answer, released as idle / network error / HTTP 500 / {ok:false} | line keeps "Checking…", polling goes on, the later done read is shown |
 * | CPU-POLL-REFUSED | EP over refusals | POST check / update answers {ok:false, code:busy} | the refusal words are shown, nothing polls |
 */
import assert from 'node:assert/strict'
import { caseTest } from '@dsh-instance/test-helpers/cases'
import { show } from '@dsh-instance/test-helpers/json'
import { json, wordsOf } from '@dsh-instance/test-helpers/page'
import { byAttr } from '@dsh-instance/test-helpers/react-shim'
import { gate } from '@dsh-instance/test-helpers/wait'
import { requestsTo, scriptedInstance } from '../pages/fakes.mjs'
import { openTab } from '../pages/open.mjs'
import { APPLIES, CODE, FIX, HOOK, ITEM, RECOVERY, ROUTES, SDKS, STATUS, TAB_POLL, WORDS } from './constants.mjs'

const [A, B] = ['fbtest-p-a', 'fbtest-p-b']
const TARGET = Object.freeze({ [A]: '1.1.0', [B]: '2.0.0' })
const BUNDLES = Object.freeze([A, B].map((name) => ({ name, version: FIX.old, description: name, enabled: true, installed: true, source: 'registry', updatable: true })))
const ROWS = Object.freeze(Object.fromEntries([A, B].map((name) => [name, { status: STATUS.update, installed: FIX.old, target: TARGET[name] }])))
const IDLE = Object.freeze({ ok: true, available: true, checking: false, checkedAt: TAB_POLL.checkedAt, applies: APPLIES.restart, rows: ROWS, job: null, staged: [], recovery: null })
const CHECKING = Object.freeze({ ...IDLE, checking: true, rows: {}, job: null })
const done = (extra) => ({ ...IDLE, ...extra })
const EMPTY_DONE = done({ rows: {}, checkedAt: TAB_POLL.checkedAt + 1 })
const REFUSAL = Object.freeze({ ok: false, code: CODE.busy })
const item = (name, state, extra = {}) => ({ name, from: FIX.old, to: TARGET[name], state, ...extra })
const job = (items, running) => ({ id: 'fbtest-poll-job', running, items })
const staged = (names) => names.map((name) => ({ name, from: FIX.old, to: TARGET[name] }))
const failedItem = (name) => item(name, ITEM.failed, { code: CODE.verification, recovery: RECOVERY.verified, restored: FIX.old })
const runningJob = (names) => done({ job: job(names.map((n, i) => (i === 0 ? item(n, ITEM.running, { phase: 'installing' }) : item(n, ITEM.queued))), true) })
const progressOf = (names) => WORDS.progress({ i: 1, n: names.length, name: names[0], from: FIX.old, to: TARGET[names[0]] })

/** Check outcomes: the completing read's answer and the line words it gives. */
const CHECK_OUTCOMES = Object.freeze([
  ['empty result', EMPTY_DONE, WORDS.none],
  ['one update', done({ rows: { [A]: ROWS[A] } }), WORDS.availableOne],
  ['up to date', done({ rows: { [A]: { status: STATUS.current, installed: FIX.old } } }), WORDS.upToDate],
  ['failed job item', done({ job: job([failedItem(A)], false) }), new RegExp(WORDS.failed(A))],
])
const checkButton = (tree) => byAttr(tree(), HOOK.check)[0]
/** Update actions: the button pressed and the names its job holds. */
const ACTIONS = Object.freeze([
  ['Update to', (tree) => byAttr(tree(), HOOK.update, A)[0], [A]],
  ['Update all', (tree) => byAttr(tree(), HOOK.updateAll)[0], [A, B]],
])
/** Job outcomes for names: the completing read and the expected line words. */
const JOB_OUTCOMES = Object.freeze([
  ['failed', (names) => done({ job: job(names.map((n, i) => (i === 0 ? failedItem(n) : item(n, ITEM.notAttempted))), false) }), (names) => new RegExp(WORDS.failed(names[0]))],
  ['staged', (names) => done({ rows: {}, job: job(names.map((n) => item(n, ITEM.staged)), false), staged: staged(names) }), () => WORDS.restartNeeded],
])
const VISIBILITY = Object.freeze([['visible', false], ['hidden', true]])
/** Failed reads: what the page's fetch gets instead of a status. */
const FAILURES = Object.freeze([
  ['network error', () => { throw new TypeError('fbtest: network down') }],
  ['HTTP 500', () => new Response('', { status: 500 })],
  ['ok false', () => json({ ok: false, code: CODE.forbidden })],
])

/**
 * The scripted instance. GET plugins/updates answers w.reads in turn (the last repeats); w.fail
 * (a FAILURES entry) replaces the next answer once; w.hold = {gate, answer} holds the next GET until
 * the gate opens, then answers it (a status object or a FAILURES entry). POST check / update answer
 * w.started and switch the GET answers to w.after.
 */
function world(initial) {
  const w = scriptedInstance()
  const base = w.respond
  const answer = (value) => (typeof value === 'function' ? value() : json(structuredClone(value)))
  const begin = () => { w.reads = [...w.after]; return answer(w.started) }
  const getUpdates = async () => {
    const { hold, fail } = w
    if (hold) { w.hold = null; await hold.gate.promise; return answer(hold.answer) }
    if (fail) { w.fail = null; return fail() }
    return answer(w.reads.length > 1 ? w.reads.shift() : w.reads[0])
  }
  const handlers = { ['GET ' + ROUTES.updates]: getUpdates, ['POST ' + ROUTES.check]: begin, ['POST ' + ROUTES.update]: begin }
  w.respond = (request) => (handlers[request.method + ' ' + request.path] ?? base)(request)
  w.plugins = { ...w.plugins, ok: true, bundles: structuredClone(BUNDLES), managed: [] }
  Object.assign(w, { reads: [initial], after: [], started: null, hold: null, fail: null })
  return w
}

/** Open the tab over world(initial); hold keeps the opening read in flight (w.hold). */
async function open(t, sdk, initial, { hidden = false, hold } = {}) {
  const w = world(initial)
  w.hold = hold ?? null
  const opened = await openTab(t, sdk, { world: w })
  const { page, tree } = opened
  await page.until(() => requestsTo(page, 'GET', ROUTES.updates).length > 0 && byAttr(tree(), HOOK.card, A).length > 0)
  page.setHidden(hidden)
  return { ...opened, w }
}
const reads = (page) => requestsTo(page, 'GET', ROUTES.updates).length
const lineWords = (tree) => { const lines = byAttr(tree(), HOOK.line); assert.equal(lines.length, 1, 'status lines: ' + lines.length); return wordsOf(lines[0]) }
const assertShows = (tree, text, when) => assert.ok(lineWords(tree).includes(text), when + ': ' + lineWords(tree))

/** Script the Host: the click answers started; reads answer started (polls - 1) times, then finished. */
function script(w, started, finished, polls = 1) {
  w.started = started
  w.after = [...Array(polls - 1).fill(started), finished]
}

/** After the completing read: no more "in progress", the outcome shown, no reads over quietMs. */
async function finishedAs(page, tree, inProgress, expected) {
  const words = lineWords(tree)
  assert.ok(!words.includes(inProgress), 'still in progress after the completing read: ' + words)
  assert.match(words, expected)
  const settled = reads(page)
  await page.tick(TAB_POLL.quietMs)
  assert.equal(reads(page), settled, 'kept polling after the work finished')
}

/** Press button, then tick pollMs at a time: inProgress holds until read number polls, which shows expected. */
async function followsToCompletion(page, tree, button, { inProgress, expected, polls }) {
  await page.press(button)
  assertShows(tree, inProgress, 'after the click')
  const start = reads(page)
  for (let n = 1; n < polls; n++) {
    await page.tick(TAB_POLL.pollMs)
    assertShows(tree, inProgress, 'after poll ' + n)
  }
  await page.tick(TAB_POLL.pollMs)
  assert.equal(reads(page) - start, polls, 'reads until the completing one')
  await finishedAs(page, tree, inProgress, expected)
}

for (const sdk of SDKS.updates) {
  caseTest(sdk, 'CPU-POLL-REG', 'hidden check, empty result', 'a hidden tab leaves "Checking for updates…" within two intervals once the Host reports the check done with no rows', async (t) => {
    const { page, tree, w } = await open(t, sdk, IDLE, { hidden: true })
    script(w, CHECKING, { ...IDLE, checking: false, rows: {}, job: null, checkedAt: TAB_POLL.checkedAt + 1 })
    await page.press(checkButton(tree))
    assertShows(tree, WORDS.checkingNow, 'after the click')
    await page.tick(TAB_POLL.pollMs * TAB_POLL.regressionPolls)
    assert.ok(!lineWords(tree).includes(WORDS.checkingNow), 'stuck: ' + lineWords(tree))
    assert.match(lineWords(tree), WORDS.none)
  })

  for (const [vis, hidden] of VISIBILITY) {
    for (const [part, finished, expected] of CHECK_OUTCOMES) {
      for (const polls of TAB_POLL.polls) {
        caseTest(sdk, 'CPU-POLL-CHECK', vis + ', ' + part + ', done on read ' + polls, 'idle → checking → done: the outcome shows at the completing read, then polling stops', async (t) => {
          const { page, tree, w } = await open(t, sdk, IDLE, { hidden })
          script(w, CHECKING, finished, polls)
          await followsToCompletion(page, tree, checkButton(tree), { inProgress: WORDS.checkingNow, expected, polls })
        })
      }
    }

    for (const [action, buttonOf, names] of ACTIONS) {
      for (const [outcome, finishedOf, expectedOf] of JOB_OUTCOMES) {
        for (const polls of TAB_POLL.polls) {
          caseTest(sdk, 'CPU-POLL-JOB', vis + ', ' + action + ', ' + outcome + ', done on read ' + polls, 'idle → job running → outcome: progress until the completing read, then the outcome, then polling stops', async (t) => {
            const { page, tree, w } = await open(t, sdk, IDLE, { hidden })
            script(w, runningJob(names), finishedOf(names), polls)
            await followsToCompletion(page, tree, buttonOf(tree), { inProgress: progressOf(names), expected: expectedOf(names), polls })
          })
        }
      }
    }

    for (const [part, status] of [
      ['idle', IDLE],
      ['staged, restart pending', done({ rows: {}, staged: staged([A]) })],
      ['staged, next start', done({ rows: {}, applies: APPLIES.nextStart, staged: staged([A]) })],
      ['finished failed job', done({ job: job([failedItem(A)], false) })],
    ]) {
      caseTest(sdk, 'CPU-POLL-IDLE', vis + ', ' + part, 'nothing runs: no GET plugins/updates over several intervals', async (t) => {
        const { page } = await open(t, sdk, status, { hidden })
        const before = reads(page)
        await page.tick(TAB_POLL.quietMs)
        assert.equal(reads(page), before, show(status))
      })
    }

    for (const [part, fail] of FAILURES) {
      caseTest(sdk, 'CPU-POLL-ERR', vis + ', ' + part, 'a failed read during a check keeps "Checking…" and the poll; the next successful done read clears it', async (t) => {
        const { page, tree, w } = await open(t, sdk, IDLE, { hidden })
        script(w, CHECKING, EMPTY_DONE)
        await page.press(checkButton(tree))
        w.fail = fail
        const start = reads(page)
        await page.tick(TAB_POLL.pollMs)
        assert.equal(reads(page) - start, 1, 'the failing read was not made')
        assertShows(tree, WORDS.checkingNow, 'after the failed read')
        await page.tick(TAB_POLL.pollMs)
        assert.equal(reads(page) - start, 2, 'polling stopped after a failed read')
        await finishedAs(page, tree, WORDS.checkingNow, WORDS.none)
      })
    }

    caseTest(sdk, 'CPU-POLL-UNMOUNT', vis, 'unmounting the tab while a check runs stops its reads', async (t) => {
      const { page, tree, w } = await open(t, sdk, IDLE, { hidden })
      script(w, CHECKING, CHECKING)
      await page.press(checkButton(tree))
      await page.tick(TAB_POLL.pollMs)
      await page.unmount('tab')
      const before = reads(page)
      await page.tick(TAB_POLL.quietMs)
      assert.equal(reads(page), before, 'read after unmount')
    })
  }

  for (const [part, late] of [['idle answer', IDLE], ...FAILURES]) {
    caseTest(sdk, 'CPU-POLL-ORDER', 'opening read resolves after the click, ' + part, "a read sent before the click and answered after it never drops the click's checking status; polling goes on and the later done read is shown", async (t) => {
      // The opening read is a refresh (no automatic check: IDLE has a checkedAt); hold it past the click.
      const held = gate()
      const { page, tree, w } = await open(t, sdk, IDLE, { hold: { gate: held, answer: late } })
      script(w, CHECKING, EMPTY_DONE)
      await page.press(checkButton(tree))
      assertShows(tree, WORDS.checkingNow, 'after the click')
      held.open()
      await page.settle()
      assertShows(tree, WORDS.checkingNow, 'after the earlier read answered')
      const start = reads(page)
      await page.tick(TAB_POLL.pollMs)
      assert.equal(reads(page) - start, 1, 'polling did not go on after the earlier read')
      await finishedAs(page, tree, WORDS.checkingNow, WORDS.none)
    })
  }

  for (const [action, buttonOf] of [['Check for updates', checkButton], ...ACTIONS.map(([name, of]) => [name, of])]) {
    caseTest(sdk, 'CPU-POLL-REFUSED', action, 'a refused click shows the refusal and starts no poll', async (t) => {
      const { page, tree, w } = await open(t, sdk, IDLE)
      script(w, REFUSAL, IDLE)
      await page.press(buttonOf(tree))
      assert.match(lineWords(tree), WORDS.busy)
      const before = reads(page)
      await page.tick(TAB_POLL.quietMs)
      assert.equal(reads(page), before, 'polled after a refusal')
      assert.match(lineWords(tree), WORDS.busy)
    })
  }
}
