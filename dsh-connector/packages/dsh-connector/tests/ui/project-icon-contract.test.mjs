/**
 * PROJECT-ICON transfer contract, the connector's half (amenities/taskboard/docs/project-icon.md "Transfer bounds";
 * requirements relayed by the lead, 2026-12-20). Written from the requirements alone: only the public export
 * validIcon({drawnIcon, iconColor, revision}) of src/ui/icon.js is used.
 *
 * The samples (./project-icon-contract/samples.mjs) are a byte-equal copy of the taskboard's
 * tests/project-icon-contract/samples.mjs (root tests/project-icon-contract.test.mjs). The taskboard's half proves each
 * accepted raw SVG parses to the sample's canonical drawing; here that canonical drawing, offered as {drawnIcon,
 * iconColor: null, revision: 1}, must pass validIcon. The canonical drawings beyond the shared bounds (a value of
 * 16385 chars, 513 segments/points, 65 shapes, 0 shapes, negative r/width/height/rx/ry/stroke-width, the audit path)
 * must be refused. Techniques: BVA over each bound, EP over number spellings and path letters.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { validIcon } from '../../src/ui/icon.js'
import { ACCEPTED, ENVELOPE, REFUSED } from './project-icon-contract/samples.mjs'

const offer = (drawnIcon) => ({ drawnIcon, ...ENVELOPE })

for (const sample of ACCEPTED) {
  test(sample.id + ' [connector] ' + sample.title + ' -> validIcon accepts the canonical drawing (iconColor null, revision 1)', () => {
    assert.equal(validIcon(offer(sample.drawing())), true)
  })
}

for (const sample of REFUSED.filter((s) => s.drawing)) {
  test(sample.id + ' [connector] ' + sample.title + ' -> validIcon refuses the canonical drawing', () => {
    assert.equal(validIcon(offer(sample.drawing())), false)
  })
}

test('PIC-CONTRACT-29 [connector] control: an accepted drawing in an invalid envelope (revision 0, iconColor red) is refused', () => {
  const drawing = ACCEPTED[0].drawing()
  assert.equal(validIcon({ drawnIcon: drawing, iconColor: null, revision: 0 }), false)
  assert.equal(validIcon({ drawnIcon: drawing, iconColor: 'red', revision: 1 }), false)
})
