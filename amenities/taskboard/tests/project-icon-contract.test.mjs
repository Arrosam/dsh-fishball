/**
 * PROJECT-ICON transfer contract, the taskboard's half (amenities/taskboard/docs/project-icon.md "Transfer bounds";
 * requirements relayed by the lead, 2026-12-20). Written from the requirements alone: only the public exports
 * parseProjectSvg(text) and validDrawnIcon(drawing) of src/project-icon.js are used.
 *
 * The samples (./project-icon-contract/samples.mjs) are a byte-equal copy of the connector's
 * tests/ui/project-icon-contract/samples.mjs (root tests/project-icon-contract.test.mjs). Here every accepted raw SVG
 * must parse to the sample's canonical drawing, the same drawing the connector's half hands to validIcon; so every
 * drawing the board accepts is one the connector accepts. Every refused raw SVG must throw {code, field: 'svg'}.
 *
 * Techniques: BVA on the raw byte cap (16384/16385), the canonical value cap (16384/16385 chars), the segment+point cap
 * (512/513, one shape and split across shapes and kinds), the shape count (0/1/64/65) and the non-negative geometry
 * (0 / -1 per attribute); EP over number spellings (exponent, plain) and implicit path repeats (moveto, c, L);
 * a decision table raw-size x canonical-size (the audit reproduction: raw within, canonical over -> too_large).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseProjectSvg, validDrawnIcon } from '../src/project-icon.js'
import { ACCEPTED, BOUNDS, CODE, NUM, REFUSED, bytesOf, commandsOf } from './project-icon-contract/samples.mjs'

const json = (value) => JSON.stringify(value)
const LONG = 200
const SHOWN = 8
/** A short, loggable view of a canonical drawing: long values are reduced to their length and ends. */
const summary = (drawing) => json({
  viewBox: drawing?.viewBox,
  shapes: drawing?.shapes?.slice(0, SHOWN).map(({ tag, attrs }) => ({ tag, attrs: Object.fromEntries(Object.entries(attrs ?? {}).map(([k, v]) =>
    [k, typeof v === 'string' && v.length > LONG ? v.slice(0, 40) + '…(' + v.length + ' chars)…' + v.slice(-40) : v])) })),
})

/** actual equals expected; a d is compared as a command list (separators are not contract), every other value exactly. */
function assertCanonical(actual, expected, label) {
  assert.deepEqual(actual?.viewBox, expected.viewBox, label + ': viewBox')
  assert.equal(actual?.shapes?.length, expected.shapes.length, label + ': shape count')
  expected.shapes.forEach((want, i) => {
    const got = actual.shapes[i]
    assert.equal(got.tag, want.tag, label + ': shape ' + i + ' tag')
    assert.deepEqual(Object.keys(got.attrs).sort(), Object.keys(want.attrs).sort(), label + ': shape ' + i + ' attribute names')
    for (const [name, value] of Object.entries(want.attrs)) {
      assert.equal(typeof got.attrs[name], 'string', label + ': shape ' + i + ' ' + name + ' is a string')
      if (name === 'd') assert.deepEqual(commandsOf(got.attrs.d), commandsOf(value), label + ': shape ' + i + ' d commands (got ' + got.attrs.d.slice(0, LONG) + ')')
      else assert.equal(got.attrs[name], value, label + ': shape ' + i + ' ' + name)
    }
  })
}
const values = (drawing) => drawing.shapes.flatMap(({ attrs }) => Object.values(attrs))

// ------------------------------------------------------------------------------------------- the samples themselves

test('PIC-CONTRACT-00 [taskboard] the samples sit where their titles say (raw bytes, canonical value lengths)', () => {
  const byId = Object.fromEntries([...ACCEPTED, ...REFUSED].map((s) => [s.id, s]))
  for (const s of [...ACCEPTED, ...REFUSED].filter((x) => x.id !== 'PIC-CONTRACT-28')) {
    assert.ok(bytesOf(s.svg()) <= BOUNDS.rawBytes, s.id + ': raw within ' + BOUNDS.rawBytes + ' bytes')
    assert.equal(Buffer.byteLength(s.svg(), 'utf8'), bytesOf(s.svg()), s.id + ': ASCII only')
  }
  assert.equal(Buffer.byteLength(byId['PIC-CONTRACT-11'].svg(), 'utf8'), BOUNDS.rawBytes)
  assert.equal(Buffer.byteLength(byId['PIC-CONTRACT-28'].svg(), 'utf8'), BOUNDS.rawBytes + 1)
  assert.equal(Math.max(...values(byId['PIC-CONTRACT-07'].drawing()).map((v) => v.length)), BOUNDS.valueChars)
  assert.equal(Math.max(...values(byId['PIC-CONTRACT-21'].drawing()).map((v) => v.length)), BOUNDS.valueChars + 1)
  const audit = byId['PIC-CONTRACT-20']
  const d = audit.drawing().shapes[0].attrs.d
  assert.equal(commandsOf(d).length, 511, 'the audit path has 511 commands (M + 510 c)')
  assert.ok(bytesOf(audit.svg()) > 10000 && bytesOf(audit.svg()) < 11000, 'raw ~10.7 KB: ' + bytesOf(audit.svg()))
  // Lower bound under any separator choice: each c holds 3 x 0.000001 and 3 x 1 with at least 5 separators.
  assert.ok(510 * (1 + 3 * NUM.microCanonical.length + 3 + 5) > BOUNDS.valueChars, 'the canonical d is over the cap whatever the separators')
})

// ------------------------------------------------------------------------------------------- accepted

for (const sample of ACCEPTED) {
  test(sample.id + ' [taskboard] ' + sample.title + ' -> parsed to the shared canonical drawing; validDrawnIcon true', (t) => {
    let drawing
    try { drawing = parseProjectSvg(sample.svg()) } catch (e) { assert.fail(sample.id + ' refused: ' + json({ code: e?.code, field: e?.field, message: e?.message })) }
    t.diagnostic('canonical ' + summary(drawing))
    assertCanonical(drawing, sample.drawing(), sample.id)
    for (const v of values(drawing)) assert.ok(v.length <= BOUNDS.valueChars, sample.id + ': a canonical value of ' + v.length + ' chars')
    assert.equal(validDrawnIcon(drawing), true, sample.id + ': the parsed drawing passes the stored-form check')
    assert.deepEqual(parseProjectSvg(sample.svg()), drawing, sample.id + ': parsing is deterministic')
  })
}

test('PIC-CONTRACT-01 [taskboard] exponent expansion: no canonical value keeps an exponent; 1e-6 and 1e20 are spelled out', () => {
  const drawing = parseProjectSvg(ACCEPTED.find((s) => s.id === 'PIC-CONTRACT-01').svg())
  for (const v of values(drawing).filter((x) => /\d/.test(x))) assert.doesNotMatch(v, /\de|\dE/, 'exponent kept in ' + v)
  const d = drawing.shapes.find((s) => s.tag === 'path').attrs.d
  assert.ok(d.includes(NUM.microCanonical) && d.includes(NUM.hugeCanonical), 'd: ' + d)
})

// ------------------------------------------------------------------------------------------- refused

for (const sample of REFUSED) {
  test(sample.id + ' [taskboard] ' + sample.title + ' -> parseProjectSvg throws ' + sample.code + ' on field svg', (t) => {
    let error = null
    let drawing
    try { drawing = parseProjectSvg(sample.svg()) } catch (e) { error = e }
    if (!error) t.diagnostic('accepted, canonical ' + summary(drawing))
    assert.ok(error, sample.id + ': accepted, expected ' + sample.code)
    assert.deepEqual({ code: error.code, field: error.field }, { code: sample.code, field: CODE.field }, sample.id + ': ' + error.message)
  })
  if (sample.drawing) {
    test(sample.id + ' [taskboard] stored-form check: validDrawnIcon refuses the canonical drawing beyond the shared bounds', () => {
      assert.equal(validDrawnIcon(sample.drawing()), false)
    })
  }
}
