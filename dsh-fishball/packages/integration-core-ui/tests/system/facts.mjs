/**
 * The one booted standalone DSH with fishball-core and fishball-ui that every system area reads: one boot,
 * its facts collected in order, then core switched off live (MODEL-ST-03) as the last step.
 */
import { scenario } from 'fishball-test-helpers/dsh-world'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { NOTICE } from '../notice/constants.mjs'
import { ROWS } from '../patch/constants.mjs'
import { factsOf } from '../support/cases.mjs'
import { NAMES } from '../support/names.mjs'
import { ROW_STATE, waitRows } from '../support/rows.mjs'
import { EXTENSION, corePackages } from '../support/world.mjs'
import { SYS } from './constants.mjs'

// These rows assert directly offered tools, not the default PTC transport.
const NATIVE_MANAGER = Object.freeze([Object.freeze({ id: NAMES.core, config: Object.freeze({ ptc: false }) })])

const settledSet = async (h) => { let s; await until(async () => { s = await h.call('snapshot'); return s?.set != null }, SYS.callMs, SYS.pollMs); return s?.set }
const connectUnknown = (h) => h.request(SEAM_TARGETS.route.connect, { method: 'POST', body: { [SEAM_TARGETS.route.targetIdField]: SYS.unknownTarget } })
/** The ids of the page's boot graph (DSH's __DSH_BOOT__ entries), DSH's own packages left out. */
async function graphIds(h) {
  const m = SYS.bootGraph.exec((await h.request('/')).text)
  if (!m) throw new Error('the page carries no __DSH_BOOT__ graph')
  return JSON.parse(m[1]).entries.map((e) => e.id).filter((id) => !id.startsWith(SYS.dshScope))
}
/** STRIP-SYS-01: the strip route's immediate first frame. */
async function firstStripFrame(h, lang) {
  const s = await JsonSseProbe.world(h, SYS.stripRoute + lang)
  try {
    await s.wait((messages) => messages.length > 0, SYS.frameMs)
    return { status: s.status, type: s.type, frame: s.messages[0] }
  } finally { await s.close() }
}

export const bothFacts = () => factsOf(scenario(SYS.home, [async (boot, f) => {
  const h = await boot({ overlay: NATIVE_MANAGER })
  f.started = await h.call('startedBundles')
  f.rows = await h.call('activeRows', { ids: [...ROWS.guards, ...ROWS.componentIds, ROWS.coreMissing] })
  f.notice = await h.call('rowConfig', { id: NOTICE.row, field: NOTICE.field })
  f.graph = await graphIds(h)
  f.tab = (await h.request(SYS.recommendedRoute)).status
  f.logs = await h.call('logs')
  f.shape = await h.call('shape')
  f.snapshot = await h.call('snapshot')
  f.set = await settledSet(h)
  f.manager = await h.call('managerTurn')
  f.strip = {}
  // A failed strip stream is kept per language, so only STRIP-SYS-01 reports it and the later facts are still collected.
  for (const lang of SYS.langs) f.strip[lang] = await firstStripFrame(h, lang).catch((error) => ({ error: error.message }))
  // STRIP-DT-02: core's per-target Connect route with an unknown id; the withdrawn K3a route.
  f.connectUnknown = await connectUnknown(h)
  f.withdrawn = await h.request(SYS.withdrawnConnect, { method: 'POST', body: {} })
  // MODEL-ST-03: core switched off live (HMR): its UI rows go, DSH's picker returns, no strip, no Connect.
  await h.call('setCore', { enabled: false })
  await waitRows(h, [SYS.modelRow], ROW_STATE.running, { budgetMs: SYS.callMs, pollMs: SYS.pollMs })
  f.off = {
    rows: await h.call('activeRows', { ids: [SYS.modelRow, ROWS.coreMissing, ...ROWS.componentIds] }),
    strip: (await h.request(SYS.stripRoute + SYS.langs[0])).status,
    connect: await connectUnknown(h),
  }
}], { packages: corePackages(), extension: EXTENSION }))