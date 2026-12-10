/**
 * ZCP-LISTEN: listenOn(server, port, host, logger), the listen step the LAN bind and the tunnel origin share (the lead,
 * 2026-12-11, R3).
 *
 * - State Transition: not listening → listening (the OS port; one lasting 'error' listener) → closed → listening again
 *   (still one); a later 'error' never throws and is logged once as logger.warn(LOG.format, LOG.serverFailed, code).
 * - Equivalence Partitioning over the listen outcome: bound (resolves the port) / the port taken (rejects, not
 *   listening, nothing warned).
 * Level: unit over real node:net servers on loopback.
 */
import assert from 'node:assert/strict'
import net from 'node:net'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { LOG, ZF } from './zcp-constants.mjs'
import { serverError, warnRecorder } from './zcp-fakes.mjs'
import { zcp } from './zcp-subject.mjs'

const ID = Object.freeze({ st: 'ZCP-LISTEN-ST-01', outcome: 'ZCP-LISTEN-EP-01' })
/** Port 0: the OS picks. */
const ANY_PORT = 0
const ERROR_EVENT = 'error'
const PORT_TAKEN = 'EADDRINUSE'

const closeServer = (server) => new Promise((resolve) => server.close(() => resolve()))
/** A net server (closed after the case if still listening) and a warn recorder. */
function serverWorld(t) {
  const server = net.createServer()
  t.after(() => (server.listening ? closeServer(server) : undefined))
  return { server, logger: warnRecorder() }
}
/** Emits an accept failure on the listening server: no throw, exactly one more warn with its code. */
function expectLoggedError(w) {
  const before = w.logger.warns.length
  assert.doesNotThrow(() => w.server.emit(ERROR_EVENT, serverError()))
  assert.deepEqual(w.logger.warns.slice(before), [[LOG.format, LOG.serverFailed, ZF.acceptErrorCode]])
}

export function registerListenCases(sdk) {
  caseTest(sdk, ID.st, 'listening', `listenOn(server, ${ANY_PORT}, ${ZF.loopback}, logger) resolves the OS port; the server listens there with one '${ERROR_EVENT}' listener; a later '${ERROR_EVENT}' (${ZF.acceptErrorCode}) does not throw, is warned once and the server keeps listening`, async (t) => {
    const { listenOn } = await zcp(sdk, 'listen')
    const w = serverWorld(t)
    const port = await listenOn(w.server, ANY_PORT, ZF.loopback, w.logger)
    assert.ok(Number.isInteger(port) && port > ANY_PORT, 'port ' + port)
    assert.deepEqual([w.server.listening, w.server.address().port], [true, port])
    assert.equal(w.server.listenerCount(ERROR_EVENT), 1)
    expectLoggedError(w)
    assert.equal(w.server.listening, true)
  })
  caseTest(sdk, ID.st, 'listen, close, listen', `listen, close, listen again on the same server: still one '${ERROR_EVENT}' listener; a later '${ERROR_EVENT}' is warned exactly once`, async (t) => {
    const { listenOn } = await zcp(sdk, 'listen')
    const w = serverWorld(t)
    await listenOn(w.server, ANY_PORT, ZF.loopback, w.logger)
    await closeServer(w.server)
    await listenOn(w.server, ANY_PORT, ZF.loopback, w.logger)
    assert.equal(w.server.listenerCount(ERROR_EVENT), 1)
    expectLoggedError(w)
  })
  caseTest(sdk, ID.outcome, 'port taken', `listenOn on a port another server holds rejects with ${PORT_TAKEN}; the server is not listening; nothing is warned`, async (t) => {
    const { listenOn } = await zcp(sdk, 'listen')
    const holder = serverWorld(t)
    const port = await listenOn(holder.server, ANY_PORT, ZF.loopback, holder.logger)
    const w = serverWorld(t)
    await assert.rejects(listenOn(w.server, port, ZF.loopback, w.logger), { code: PORT_TAKEN })
    assert.equal(w.server.listening, false)
    assert.deepEqual(w.logger.warns, [])
  })
}
