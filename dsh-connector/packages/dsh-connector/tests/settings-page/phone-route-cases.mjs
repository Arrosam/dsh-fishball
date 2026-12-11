/**
 * TF-PAIR-ROUTE: the settings page no longer has M3's owner-only route POST /api/dsh-connector/phone/pair (token-first
 * item 1, R1.6; ARCH §8 "Pair phone"). Decision Table over how the routes are made (routes() / registerSettingsPage)
 * × a pairPhone option handed in or not: in every rule no route serves the pair path, and SETTINGS_PAGE.route names
 * no phonePair. Level: the route list over the real token registry (../tokens/world.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { worldFor } from '../tokens/world.mjs'
import { PAIR_ROUTE } from '../phone/constants.mjs'
import { SUBJECT } from './constants.mjs'
import { pageModule } from './subject.mjs'

const ID = 'TF-PAIR-ROUTE-DT-01'
/** A pairPhone port as M3 wired it (it must be ignored), recording any call. */
const pairPort = (calls) => async (...args) => { calls.push(args); return { ok: true } }

export function registerPhoneRouteCases(sdk) {
  caseTest(sdk, ID, 'constant', `SETTINGS_PAGE.route has no ${PAIR_ROUTE.key} and no value ${PAIR_ROUTE.path}`, async () => {
    const route = (await pageModule(sdk))[SUBJECT.constants].route
    assert.equal(Object.hasOwn(route, PAIR_ROUTE.key), false)
    assert.deepEqual(Object.values(route).filter((p) => p === PAIR_ROUTE.path), [])
  })
  for (const [part, withPort] of [['routes(), no pairPhone', false], ['routes(), a pairPhone handed in', true]]) {
    caseTest(sdk, ID, part, `no route serves ${PAIR_ROUTE.path}${withPort ? '; the port is never called' : ''}`, async (t) => {
      const world = await worldFor(t, sdk)
      const calls = []
      const routes = (await pageModule(sdk))[SUBJECT.routes]({ tokens: world.registry, logger: world.logger, ...(withPort ? { pairPhone: pairPort(calls) } : {}) })
      assert.deepEqual(routes.filter((r) => r.path === PAIR_ROUTE.path).map((r) => r.path), [])
      assert.deepEqual(calls, [])
    })
  }
  for (const [part, withPort] of [['registerSettingsPage, no pairPhone', false], ['registerSettingsPage, a pairPhone handed in', true]]) {
    caseTest(sdk, ID, part, `connection.fetch.register is never asked for ${PAIR_ROUTE.path}`, async (t) => {
      const world = await worldFor(t, sdk)
      const registered = []
      const ctx = { connection: { fetch: { register: (options) => { registered.push(options.path); return () => {} } } }, effect: (fn) => fn() }
      await (await pageModule(sdk))[SUBJECT.register](ctx, { tokens: world.registry, logger: world.logger, ...(withPort ? { pairPhone: pairPort([]) } : {}) })
      assert.ok(registered.length > 0, 'harness: nothing was registered')
      assert.deepEqual(registered.filter((p) => p === PAIR_ROUTE.path), [])
    })
  }
}
