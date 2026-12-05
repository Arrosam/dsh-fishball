/**
 * SESSIONS-WATCH SYS S1–S4 (DESIGN §35): core reads a connected target's sessions only while a page watches
 * the page stream, and fishball-ui's strip topic carries them. One real interval lifecycle against a fake
 * target: idle (no stream), opened, a session that starts and stops by itself, closed.
 *
 * Techniques: ST (S4 idle → S3 open → S1 started → S2 stopped → S4 closed), BVA (one watch interval).
 * Level: system. Its own test file so a release run can select or skip its interval-bound sleeps.
 */
import assert from 'node:assert/strict'
import { TOOL } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { sleep, until } from 'fishball-test-helpers/wait'
import { TARGETS } from 'fishball-core/contracts'
import { SEAM_PAGE_STREAM, SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { SYS } from '../system/constants.mjs'
import { factsOf, show, timedCase } from '../support/cases.mjs'
import { EXTENSION, corePackages } from '../support/world.mjs'
import { WATCH } from './constants.mjs'

const INTERVAL_AND_MARGIN_MS = WATCH.intervalMs + WATCH.marginMs
const query = (lang) => '?' + new URLSearchParams({ [SEAM_PAGE_STREAM.langParameter]: lang, [SEAM_PAGE_STREAM.zoneParameter]: Intl.DateTimeFormat().resolvedOptions().timeZone })
/** Per-target token reference (core's contracts TARGETS.credentials). */
const tokenRefOf = ({ targetId, endpointEpoch }) => {
  const c = TARGETS.credentials
  const part = (text) => text.split(c.refReplaced).join(c.refReplacement)
  return c.tokenRefPrefix + part(targetId) + c.tokenRefSeparator + part(endpointEpoch)
}
const inStrip = (id) => (messages) => messages.some((m) => m?.topic === SEAM_PAGE_STREAM.topic.strip && m.frame?.targets?.some((t) => t.sessions?.some((x) => x.sessionId === id)))

export function registerWatchCases() {
  const facts = factsOf(scenario(WATCH.home, [async (boot, f) => {
    const h = await boot()
    const sessions = []
    const fake = await startFakeDsh({ name: WATCH.targetName, onTool: (name) => (name === TOOL.sessionsList ? { sessions: structuredClone(sessions) } : undefined) })
    try {
      const added = await h.call('targetAction', { op: 'add', args: [fake.url()] })
      if (!added.ok) throw new Error('add refused: ' + show(added))
      const view = async () => (await h.call('targets')).targets.find((t) => t.targetId === added.targetId)
      await h.call('credSet', { ref: tokenRefOf(await view()), value: fake.addEntry().secret })
      const reads = () => fake.callsOf(TOOL.sessionsList).length
      f.connected = Boolean(await until(async () => { const v = await view(); return v?.state === SEAM_TARGETS.state.connected && Array.isArray(v.runningSessions) }, WATCH.connectMs, WATCH.pollMs))
      // S4: no page stream → no read over one interval and a margin.
      let n = reads()
      await sleep(INTERVAL_AND_MARGIN_MS)
      f.s4idle = reads() - n
      const stream = await JsonSseProbe.world(h, SEAM_PAGE_STREAM.route + query(SYS.langs[0]))
      try {
        f.streamStatus = stream.status
        f.s3 = Boolean(await until(() => reads() > n, WATCH.atOnceMs, WATCH.pollMs))
        sessions.push({ ...WATCH.session })
        const id = WATCH.session.sessionId
        f.s1 = Boolean(await until(async () => (await view())?.runningSessions?.some((x) => x.sessionId === id), INTERVAL_AND_MARGIN_MS, WATCH.pollMs))
        f.s1strip = Boolean(await stream.wait(inStrip(id), WATCH.marginMs))
        sessions[0].running = false
        f.s2 = Boolean(await until(async () => (await view())?.runningSessions?.length === 0, INTERVAL_AND_MARGIN_MS, WATCH.pollMs))
      } finally { await stream.close() }
      await sleep(WATCH.marginMs)
      n = reads()
      await sleep(INTERVAL_AND_MARGIN_MS)
      f.s4closed = reads() - n
    } finally { await fake.stop() }
  }], { packages: corePackages(), extension: EXTENSION }))

  const t = timedCase(WATCH.caseMs)
  t('SESSIONS-WATCH', 'SYS S4 idle', 'a connected target, no page stream: no sessions_list read over one interval', async () => {
    const f = await facts('connected', 's4idle')
    assert.equal(f.connected, true, 'the target never connected')
    assert.equal(f.s4idle, 0)
  })
  t('SESSIONS-WATCH', 'SYS S3', 'the page stream opens: one read at once, well inside one interval', async () => {
    const f = await facts('s3', 'streamStatus')
    assert.equal(f.streamStatus, SYS.ok)
    assert.equal(f.s3, true)
  })
  t('SESSIONS-WATCH', 'SYS S1', "a session that starts by itself appears in core's targets within one interval, and in fishball-ui's strip topic on the page stream", async () => {
    const f = await facts('s1', 's1strip')
    assert.equal(f.s1, true, 'not in ui.targets')
    assert.equal(f.s1strip, true, 'not in the strip topic')
  })
  t('SESSIONS-WATCH', 'SYS S2', 'it stops running: gone within one interval', async () => {
    assert.equal((await facts('s2')).s2, true)
  })
  t('SESSIONS-WATCH', 'SYS S4 closed', 'the last page stream closed: no more reads over one interval', async () => {
    assert.equal((await facts('s4closed')).s4closed, 0)
  })
}
