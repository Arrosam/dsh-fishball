/**
 * MAIN-LOOK-INT-01: the look the owner chose for Fishball's main session, in a connected DSH, with no doubles:
 * a real DSH with the real connector (and its embed-UI) and a real standalone Fishball paired to it
 * (support/look-pair.mjs). Read only from the connector's UI snapshot (route and stream) and its real tool list.
 *
 * Requirements (docs/design/connected-look):
 * - core's embed-ui.identity.set call carries the RESOLVED look: a preset colour as its key, a custom hex as
 *   lowercase #rrggbb, 'drawing' only while main has a drawing, else 'fishball' with the kept colour;
 * - it goes out on connect, on a committed save, on a drawing or clear, after a reconnect and after a restart;
 * - the snapshot states `appearances` and `icons` by principal, both updated in one frame; the drawing's own
 *   colour is never sent; offline keeps them, a connector restart starts empty, unpairing drops them.
 *
 * Technique: state transitions over one pair per SDK, the cases in order. `next` is strict: the look a live change
 * brings must be the very next one the stream shows, so a stray or half-applied look in between fails the case.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { show } from '@dsh-instance/test-helpers/json'
import { missingSibling } from '@dsh-instance/test-helpers/siblings'
import { LOOK, LookPair, NO_LOOK } from './support/look-pair.mjs'

const skip = missingSibling('connector') || missingSibling('fishball')
const ID = 'MAIN-LOOK-INT-01'
/** The owner's custom colour as typed (three digits, mixed case) and as sent. */
const CUSTOM = Object.freeze({ typed: '#0Af', sent: '#00aaff' })
const SIDE = 24

const look = (icon, color, drawing = null) => ({ appearance: { icon, color }, icon: drawing })
/** A one-circle drawing of radius `r`: as main submits it, and as the connector states it at `revision` (project-icon.md). */
const circle = (r) => ({
  svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIDE} ${SIDE}"><circle cx="12" cy="12" r="${r}"/></svg>`,
  at: (revision) => ({
    drawnIcon: { viewBox: [0, 0, SIDE, SIDE], shapes: [{ tag: 'circle', attrs: { cx: '12', cy: '12', r: String(r), fill: 'currentColor', stroke: 'none' } }] },
    iconColor: null,
    revision,
  }),
})
const FIRST = circle(8)
const SECOND = circle(6)
/** The board's revisions: one per drawing and per clear of one (project-icon.md "Stored / published shape"). */
const REVISION = Object.freeze({ first: 1, second: 2, clear: 3, again: 4, afterRestart: 5, afterLiveRestart: 6 })
const drawn = (drawing, revision) => look('drawing', CUSTOM.sent, drawing.at(revision))

eachSdk((sdk) => {
  let pair
  /** The case that did not finish: the later ones build on its state. */
  let unfinished
  after(() => pair?.close())
  const step = (part, title, fn) => caseTest(sdk, ID, part, title, async (t) => {
    if (unfinished) return t.skip('builds on "' + unfinished + '", which did not finish')
    unfinished = part
    await fn(t)
    unfinished = undefined
  }, { skip })
  /** The stream's next look is `expected`, and the state route says the same. */
  const arrives = async (expected, what) => {
    assert.deepEqual(await pair.stream.next(pair.key), expected, what)
    assert.deepEqual(await pair.look(), expected, what + ' (state route)')
  }
  const saves = async (appearance) => {
    assert.deepEqual(await pair.save(appearance), { ok: true })
    assert.deepEqual(await pair.saved(), appearance)
  }
  const draws = async (args, revision) => {
    const result = await pair.draw(args)
    assert.deepEqual([result?.ok, result?.revision], [true, revision], show(result))
  }

  step('listing', 'the real connector lists embed-ui.identity.set as a closed tool: icon required, appearance an optional object', async () => {
    pair = new LookPair(sdk)
    await Promise.all([pair.startConnector(), pair.fishball.start()])
    const tools = await pair.listing()
    const tool = tools.find(({ name }) => name === LOOK.identityTool)
    assert.ok(tool, LOOK.identityTool + ' is not listed: ' + show(tools.map(({ name }) => name)))
    const { properties, required, additionalProperties } = tool.inputSchema
    assert.deepEqual([Object.keys(properties).sort(), required, additionalProperties], [['appearance', 'icon'], ['icon'], false])
    assert.equal(properties.appearance.type, 'object')
  })

  step('connect', 'pairing brings the current look before anything was saved: Fishball in magenta, no drawing', async () => {
    await pair.pair()
    await arrives(look('fishball', 'magenta'), 'the look of a Fishball with nothing saved')
    assert.deepEqual(await pair.principals(), [pair.key], 'only the calling principal has a look')
  })

  step('preset', 'a saved preset icon and colour arrive as their keys', async () => {
    await saves({ icon: 'rocket', color: 'blue' })
    await arrives(look('rocket', 'blue'), 'the saved preset')
  })

  step('custom', 'a saved custom colour arrives as lowercase #rrggbb and the setting keeps the typed text', async () => {
    await saves({ icon: 'rocket', color: CUSTOM.typed })
    await arrives(look('rocket', CUSTOM.sent), 'the custom colour')
  })

  step('drawing', "main's own drawing shows only once chosen, in the saved colour, never its own; a redraw replaces it", async () => {
    await draws({ svg: FIRST.svg, color: 'mint' }, REVISION.first)
    await saves({ icon: 'drawing', color: CUSTOM.typed })
    await arrives(drawn(FIRST, REVISION.first), 'the chosen drawing (the drawing alone must have sent nothing)')
    await draws({ svg: SECOND.svg }, REVISION.second)
    await arrives(drawn(SECOND, REVISION.second), 'the redraw')
  })

  step('clear', 'clearing the drawing shows Fishball in the kept colour while the choice stays saved; a new drawing returns without a save', async () => {
    await draws({ svg: null }, REVISION.clear)
    await arrives(look('fishball', CUSTOM.sent), 'the cleared drawing')
    assert.deepEqual(await pair.saved(), { icon: 'drawing', color: CUSTOM.typed }, 'the clear changed the saved choice')
    await draws({ svg: FIRST.svg }, REVISION.again)
    await arrives(drawn(FIRST, REVISION.again), 'the new drawing')
  })

  const stopsFishball = async () => {
    await pair.fishball.stop()
    await pair.entryWhen((entry) => entry.connected === false)
  }
  /**
   * The stream shows nothing between the last look and a redraw made now, so nothing else was sent before it:
   * a stray look (the fish before the board handed over its drawing) would be the next one instead.
   */
  const onlyThenRedraws = async (drawing, revision, what) => {
    await draws({ svg: drawing.svg }, revision)
    await arrives(drawn(drawing, revision), what)
  }

  // The connector restarts while Fishball is down, so what it shows afterwards can only come from the restarted Fishball.
  step('Fishball restart', "offline keeps the look, a restarted connector starts without one, and a restarted Fishball's first and only look is the drawing, without a save", async () => {
    const before = drawn(FIRST, REVISION.again)
    await stopsFishball()
    assert.deepEqual(await pair.look(), before, 'the look of an offline Fishball')
    await pair.stopConnector()
    await pair.startConnector()
    assert.equal((await pair.entryWhen(Boolean)).paired, true, 'precondition: the pairing survives the restart')
    assert.deepEqual(await pair.look(), NO_LOOK, 'a restarted connector')
    await pair.fishball.start()
    await arrives(before, 'the first look of a restarted Fishball')
    await onlyThenRedraws(SECOND, REVISION.afterRestart, 'the only look of a restarted Fishball before a redraw')
  })

  step('Fishball restart, connector up', 'the look is never anything but the drawing while Fishball restarts and reconnects', async () => {
    const before = drawn(SECOND, REVISION.afterRestart)
    await stopsFishball()
    await pair.fishball.start()
    await pair.entryWhen((entry) => entry.connected)
    assert.deepEqual(await pair.look(), before, 'the look after the reconnect')
    await onlyThenRedraws(FIRST, REVISION.afterLiveRestart, 'the look changed during the restart')
  })

  step('connector restart', "the connector's DSH restarts under a running Fishball: the look comes back with the reconnect", async () => {
    await pair.stopConnector()
    await pair.startConnector()
    await arrives(drawn(FIRST, REVISION.afterLiveRestart), 'the look after the reconnect')
  })

  step('unpair', 'removing the token entry drops the look and the drawing', async () => {
    assert.deepEqual(await pair.unpair(), { ok: true })
    await pair.entryWhen((entry) => entry === undefined)
    await arrives(NO_LOOK, 'an unpaired Fishball')
  })
})
