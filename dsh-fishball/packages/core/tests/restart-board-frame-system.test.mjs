/**
 * The restart board refusal (2026-12-22, R5), written from the requirement only: a host restarts; the page opens its one
 * page stream before main is active, so the board topic's frame names no main; then the page POSTs the manager-session
 * route, which resumes main. Every open board reader must end on a frame naming main, with no board write and no reload.
 *
 * Level: system. A real DSH restarted on one home, core and its bundled fishball-taskboard, both real event streams and the
 * stored board file; only the scripted model and the test home are harnesses. In process: SESSCHG-* (session-change) and the
 * board's own RBR-* rows (fishball-taskboard).
 * Technique: state transition (main known → host restarted, main not active → main resumed).
 */
import assert from 'node:assert/strict'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { caseTest } from 'fishball-test-helpers/cases'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { packageByName } from 'fishball-test-helpers/packages'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { bootCore, post } from './support/core-world.mjs'
import { readStoredBoardRaw } from './l13/support.mjs'

const RB = Object.freeze({
  home: 'fbtest-restart-board', turn: 'fbtest restart board turn',
  session: '/api/fishball/session', fallback: '/api/fishball-taskboard/events',
  page: SEAM_PAGE_STREAM.route + '?' + new URLSearchParams({ [SEAM_PAGE_STREAM.langParameter]: 'en', [SEAM_PAGE_STREAM.zoneParameter]: 'UTC' }),
  topic: 'fishball-taskboard', ok: 200,
})
const OPTIONS = Object.freeze({ timeout: 480_000 })
const BOARD = packageByName(RB.topic)
/** Core with its bundled task board linked beside it, as an installed core tarball carries it. */
const boot = (home) => bootCore(home, { packages: [{ dir: BOARD.abs, name: BOARD.name, selected: false }] })

/** The ids each reader's board frames name, in order: the page topic's [managerSessionId, board.managerSessionId], the fallback's own. */
const pageIds = (messages) => messages.filter((m) => m[SEAM_PAGE_STREAM.field.topic] === RB.topic).map(({ [SEAM_PAGE_STREAM.field.frame]: frame }) => [frame.managerSessionId, frame.board.managerSessionId])
const fallbackIds = (messages) => messages.map((view) => [view.managerSessionId])

/** The page's manager-session POST: main, active. */
async function openMain(h) {
  const response = await post(h, RB.session)
  assert.equal(response.status, RB.ok, 'the manager-session route answers: ' + response.text)
  return response.json.sessionId
}

caseTest('RESTART-BOARD-ST-01', 'streams open before main is active', 'after a restart both board streams first name no main; once the page has opened main, the latest frame of each names it, and the stored board is unchanged', OPTIONS, async (t) => {
  const home = newHome(RB.home)
  t.after(() => removeHome(home, RB.home))
  let h = await boot(home)
  t.after(() => h.stop())
  const main = await openMain(h)
  await h.call('turn', { sessionId: main, text: RB.turn })
  await h.stop()

  h = await boot(home)
  const readers = []
  for (const [name, route, idsOf] of [['the page stream', RB.page, pageIds], ['the fallback stream', RB.fallback, fallbackIds]]) {
    const probe = await JsonSseProbe.world(h, route)
    t.after(() => probe.close())
    readers.push({ name, probe, idsOf })
    assert.ok(await probe.wait((messages) => idsOf(messages).length > 0), name + ': a first board frame')
    assert.ok(idsOf(probe.messages).at(-1).every((id) => id === null), 'precondition: ' + name + ' names no main yet: ' + JSON.stringify(idsOf(probe.messages)))
  }
  const stored = await readStoredBoardRaw(h)
  assert.equal(await openMain(h), main, 'the restarted host resumes the same main')
  for (const { name, probe, idsOf } of readers) {
    const named = await probe.wait((messages) => idsOf(messages).at(-1).every((id) => id === main))
    assert.ok(named, name + ' ends on a board frame naming main ' + main + ': ' + JSON.stringify(idsOf(probe.messages)))
  }
  assert.equal(await readStoredBoardRaw(h), stored, 'no board write')
})
