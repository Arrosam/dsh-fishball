/**
 * Core's one page stream with fishball-ui and fishball-taskboard installed (DESIGN §34; old
 * fishball-ui.connections system rows CONN-SYS-*, and the coverage gap PS-TB), by business area:
 * host registration (registration.mjs), carrier delivery and language (carrier.mjs), the board topic
 * and its binding (board.mjs), the page's connection budget and composer (page.mjs).
 *
 * Level: system. ONE real standalone DSH (fishball-test-helpers/dsh-world) with fishball-core,
 * fishball-ui (core's ./ui component row) and fishball-taskboard installed as DSH's add installs them;
 * the carrier read from Node with the owner's cookie; DSH's web UI in headless Chromium. The common
 * setup runs once, then each area in this order, each behind its own reset boundary (area.mjs).
 */
import { scenario } from 'fishball-test-helpers/dsh-world'
import { HOME, MODEL, SESSION_ROUTE } from '../constants.mjs'
import { quiet } from '../support/wire.mjs'
import { EXTENSION, corePackages, taskboardPackage } from '../support/world.mjs'
import { BoardArea, readBoard } from './board.mjs'
import { CarrierArea } from './carrier.mjs'
import { PageArea } from './page.mjs'
import { RegistrationArea } from './registration.mjs'

/** The manager session, a routable model, and the owner's zone stored (common to every area). */
async function setup(h, f) {
  f.manager = (await h.request(SESSION_ROUTE, { method: 'POST', body: {} })).json?.sessionId
  if (typeof f.manager !== 'string') throw new Error('no manager session')
  await h.call('mutate', { ns: MODEL.namespace, ops: [{ op: 'set', path: [...MODEL.path], value: MODEL.routable }] })
  await h.call('idle', { sessionId: f.manager })
  // The page's first board read stores the owner's zone (docs/plugins/fishball-taskboard.md §4), as the
  // Task board does before it follows the stream. The store write runs after the answer (service.js
  // setZone) and is a board change: let it land, so a carrier's own tz finds it stored and its open
  // sends one frame per topic.
  await readBoard(h)
  await quiet()
}

export function registerStreamCases() {
  const areas = [new RegistrationArea(), new CarrierArea(), new BoardArea(), new PageArea()]
  const facts = scenario(HOME.stream, [async (boot, f) => {
    const h = await boot()
    await setup(h, f)
    for (const area of areas) f[area.name] = await area.run(h, f)
  }], { packages: [...corePackages(), taskboardPackage()], extension: EXTENSION })
  for (const area of areas) {
    area.facts = facts
    area.rows()
  }
}
