/**
 * The status card's read-only Fishball port row (README "Fishball port and Exposed URL"; the
 * instance status route's `launch` {requestedPort, port, busy}): [data-fishball-instance-port] says
 * "Automatic" without a requested port, "Listening on {p}" when the ready child uses the requested
 * port, "{p} in use · on {q}" when the requested port was busy, and is hidden while a requested
 * port's child is not running (port null).
 *
 * | Case | Technique | state | launch | Expected |
 * |---|---|---|---|---|
 * | PORT-DT automatic ×2 | DT | ready / stopped | no requested port | Automatic |
 * | PORT-DT listening | DT | ready | requested p, listening on p | Listening on p |
 * | PORT-DT busy | DT | ready | requested p busy, on q | p in use · on q |
 * | PORT-DT requested ×2 | DT | stopped / failed | requested p, no port (busy false / true) | no row |
 */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { wordsOf } from '@dsh-instance/test-helpers/page'
import { findAll } from '@dsh-instance/test-helpers/react-shim'
import { NO_PORT } from '../support/constants.mjs'
import { HOOK, PORT_ROW, STATE } from './constants.mjs'
import { scriptedInstance, statusOf } from './fakes.mjs'
import { openSettings } from './open.mjs'

const { requested: p, actual: q } = PORT_ROW
const launch = (requestedPort, port, busy) => ({ requestedPort, port, busy })
/** [part, state, launch, the row's words or null (hidden)]. */
const ROWS = Object.freeze([
  ['automatic, ready', STATE.ready, launch(null, q, false), PORT_ROW.automatic],
  ['automatic, stopped', STATE.stopped, NO_PORT, PORT_ROW.automatic],
  ['listening', STATE.ready, launch(p, p, false), PORT_ROW.listening(p)],
  ['busy', STATE.ready, launch(p, q, true), PORT_ROW.busy(p, q)],
  ['requested, stopped', STATE.stopped, launch(p, null, false), null],
  ['requested busy, failed', STATE.failed, launch(p, null, true), null],
])

eachSdk((sdk) => {
  for (const [part, state, value, words] of ROWS) {
    caseTest(sdk, 'PORT-DT', part, `${state} with launch ${JSON.stringify(value)} → ${words === null ? 'no port row' : '"' + words + '"'}`, async (t) => {
      const { page, tree } = await openSettings(t, sdk, { world: scriptedInstance({ status: statusOf(state, { busy: false, launch: value }) }) })
      await page.until(() => findAll(tree(), (n) => n.props[HOOK.state] === state).length > 0)
      const rows = findAll(tree(), (n) => n.props[HOOK.port] !== undefined && n.props[HOOK.port] !== false)
      if (words === null) return assert.deepEqual(rows, [])
      assert.equal(rows.length, 1)
      assert.ok(wordsOf(rows[0]).includes(PORT_ROW.label), 'the row has no label: ' + wordsOf(rows[0]))
      assert.ok(wordsOf(rows[0]).includes(words), 'the row says ' + wordsOf(rows[0]))
      assert.deepEqual(page.errors, [])
    })
  }
})
