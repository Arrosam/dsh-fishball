/**
 * PROJECT-ICON, embed-UI's drawing half (task t_c2c8b057; amenities/taskboard/docs/project-icon.md "Main identity to
 * core and the connector" and "Palette"; host-services/ui.d.ts UiSnapshot.icons / hosted.key). From the requirements:
 * FishballIcon (the hosted sidebar fish) and FrameChrome (the hosted window's header) draw the principal's self-drawn
 * icon when the snapshot has a valid one for hosted.key: with a colour a rounded tile in the palette's surface colour
 * and the glyph in its ink colour (2/3 of the seat), without one the glyph in currentColor and no palette colour;
 * otherwise the fish. Data that is not valid falls back to the fish and never makes script / foreignObject / style
 * nodes, on* / href / style attributes, or HTML.
 *
 * Techniques: a decision table over (icon for hosted.key: none, another principal's, colour, no colour; hosted.key
 * null) × the two seats; a state transition none → set → replaced → cleared over the live stream; EP over invalid data
 * the page receives (a tampered snapshot: the connector never publishes such data, so the page's own whitelist is the
 * one under test). Level: integration in the U-DRAW world (world.mjs): the real UI backend and C-EXT, the real client.
 * Not checked: the exact 2/3 geometry (no layout engine in the scripted page).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { uncoercedColors } from '../../../tests/ui/icon-support.mjs'
import { world } from './cases.mjs'
import { FIXTURE, WAIT } from './constants.mjs'
import { BAD_ICONS, DRAWN, SEATS, allPaletteHexes, anyColour, anyHex, assertNothingHostile, expectSeat, glyph, glyphNodes, hostedOf, iconOf, json, mountSeat, seatNodes, setIcon, tamperedPage, textValues, tileOf } from './drawn-icon-support.mjs'

const draw = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: WAIT.testMs }, fn)

const ICON_BLUE = 'blue'

export function registerDrawnIconCases(sdk) {
  // ICON-DRAW-DT: [label, hosted.key, whose icon (null: none), the icon, what the seat draws].
  const RULES = [
    ['no icon', DRAWN.hostedKey, null, null, 'fish'],
    ['an icon of another principal only', DRAWN.hostedKey, FIXTURE.navigator, iconOf(), 'fish'],
    ['hosted.key null', null, FIXTURE.fishball, iconOf(), 'fish'],
    ['the hosted principal\'s icon, colour blue', DRAWN.hostedKey, FIXTURE.fishball, iconOf(), 'icon'],
    ['the hosted principal\'s icon, no colour', DRAWN.hostedKey, FIXTURE.fishball, iconOf({ iconColor: null }), 'icon'],
  ]
  for (const seat of SEATS) {
    for (const [label, key, owner, icon, want] of RULES) {
      draw(sdk, 'ICON-DRAW-DT-02', seat + ': ' + label, `${seat === 'fish' ? 'FishballIcon (hosted sidebar fish)' : 'FrameChrome (hosted window header)'}: ${label} → the ${want}`, async (t) => {
        const { w, page } = await world(t, sdk, { host: { hosted: hostedOf(key) } })
        if (owner) await setIcon(w, owner, icon)
        const view = await mountSeat(page, seat)
        const nodes = await expectSeat(page, view, seat, want)
        if (want === 'icon') {
          const tones = icon.iconColor ? DRAWN.palette[icon.iconColor] : null
          if (tones) {
            assert.ok(tileOf(nodes, icon.iconColor), 'no tile in the ' + icon.iconColor + ' palette colour: ' + json(textValues(nodes)))
          } else {
            assert.ok(!anyHex(nodes, allPaletteHexes) && !anyColour(nodes), 'a palette colour without iconColor: ' + json(textValues(nodes)))
            const [shape] = glyphNodes(nodes)
            assert.equal(String(shape.props.stroke), 'currentColor', 'the uncoloured glyph is not in currentColor')
          }
        }
        assertNothingHostile(page)
      })
    }
  }

  // Lead's rule (2026-12-20): in the drawers an unknown iconColor reads as no colour (as the taskboard and fishball-ui
  // drawers); the backend refuses it, so the page sees it only from tampered data.
  for (const seat of SEATS) {
    draw(sdk, 'ICON-DRAW-DT-03', seat + ': iconColor not in the palette', `${seat}: the snapshot gives hosted.key an icon whose iconColor is unknown → the glyph without a tile or palette colour; the colour text never reaches the page`, async (t) => {
      const tamper = (state) => ({ ...state, hosted: hostedOf(DRAWN.hostedKey), icons: { [DRAWN.hostedKey]: iconOf({ iconColor: DRAWN.marker }) } })
      const { page } = await world(t, sdk, { host: { hosted: hostedOf(DRAWN.hostedKey) }, page: tamperedPage(tamper) })
      const view = await mountSeat(page, seat)
      const nodes = await expectSeat(page, view, seat, 'icon')
      assert.ok(!anyHex(nodes, allPaletteHexes) && !anyColour(nodes), 'a palette colour for an unknown iconColor: ' + json(textValues(nodes)))
      assertNothingHostile(page)
    })
  }

  for (const seat of SEATS) {
    draw(sdk, 'ICON-DRAW-DT-03', seat + ': iconColor not coerced', `${seat}: an iconColor of another type that converts to a palette key (lists, an object, …), each after a blue icon → the glyph without a tile or palette colour; no error`, async (t) => {
      let iconColor = ICON_BLUE
      const tamper = (state) => ({ ...state, hosted: hostedOf(DRAWN.hostedKey), icons: { [DRAWN.hostedKey]: iconOf({ iconColor }) } })
      const { w, page } = await world(t, sdk, { host: { hosted: hostedOf(DRAWN.hostedKey) }, page: tamperedPage(tamper) })
      const view = await mountSeat(page, seat)
      const shows = async (value, blue, what) => {
        iconColor = value
        w.handover.fire()
        assert.ok(await page.waitFor(() => { const nodes = seatNodes(view, seat); return glyphNodes(nodes).length > 0 && tileOf(nodes, ICON_BLUE) === blue }), what + ': ' + json(textValues(seatNodes(view, seat))))
        assert.equal(anyHex(seatNodes(view, seat), allPaletteHexes), blue, what)
      }
      for (const [label, value] of uncoercedColors()) {
        await shows(ICON_BLUE, true, 'before ' + label)
        await shows(value, false, label)
      }
      assertNothingHostile(page)
      assert.deepEqual(page.errors, [])
    })
  }

  for (const seat of SEATS) {
    draw(sdk, 'ICON-DRAW-ST-02', seat, `${seat}: fish → icon set (r1) → replaced (r2, another glyph) → cleared (null) → fish, live over the stream`, async (t) => {
      const { w, page } = await world(t, sdk, { host: { hosted: hostedOf(DRAWN.hostedKey) } })
      const view = await mountSeat(page, seat)
      await expectSeat(page, view, seat, 'fish')
      await setIcon(w, FIXTURE.fishball, iconOf())
      await expectSeat(page, view, seat, 'icon')
      await setIcon(w, FIXTURE.fishball, iconOf({ revision: 2, iconColor: 'mint' }, { shapes: [glyph(DRAWN.d2)] }))
      const nodes = await expectSeat(page, view, seat, 'icon', DRAWN.d2)
      assert.equal(glyphNodes(nodes).length, 0, 'the replaced glyph is still drawn')
      await setIcon(w, FIXTURE.fishball, null)
      await expectSeat(page, view, seat, 'fish', DRAWN.d2)
    })
  }

  // ICON-DRAW-EP-03: invalid data the page receives for hosted.key → the fish, nothing hostile created.
  for (const seat of SEATS) {
    for (const [label, bad] of BAD_ICONS) {
      draw(sdk, 'ICON-DRAW-EP-03', seat + ': ' + label, `${seat}: the snapshot gives hosted.key ${label} → the fish; no script/foreignObject/style node, no on*/href/style attribute, no injected text`, async (t) => {
        const tamper = (state) => ({ ...state, hosted: hostedOf(DRAWN.hostedKey), icons: { [DRAWN.hostedKey]: bad } })
        const { page } = await world(t, sdk, { host: { hosted: hostedOf(DRAWN.hostedKey) }, page: tamperedPage(tamper) })
        const view = await mountSeat(page, seat)
        await page.waitFor(() => false, WAIT.quietMs)
        assertNothingHostile(page)
        await expectSeat(page, view, seat, 'fish')
      })
    }
  }
}

forEachVersion((version) => {
  registerDrawnIconCases(version)
})