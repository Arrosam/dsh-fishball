/**
 * NO-DIRECT-TO-USER contract rows. Part 1 (the user, 2026-11-30) removed the phase-2 widening of K3
 * (ManagedAskCard, ManagedAskAnswer, ManagedQuestionAnswer, PlanReviewAnswer). Part 2, the user's final
 * decision the same day ("Do not allow cards to go directly to the user … Only Fishball may ask the
 * user."), removes the target permission card too (R2): `AskCard`, `AskCardAnswer` and `ui.asks` are
 * gone; `AskCardFrame.cards` holds `FishballQuestionCard` only; index.d.ts re-exports Fishball's own
 * question types from ./ask-card.js. Black box: declaration text only, through the K3 reader.
 *
 * Case id K3a-ASK; techniques: EP over the exported / declared names (kept vs removed), over
 * FishballUi's members and over the frame's card type.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { elementType } from './contracts.mjs'
import { needDeclarations } from './contracts.mjs'
import { blankComments, splitTop } from './declarations.mjs'
import { MANAGED, TYPES } from './k3a-constants.mjs'
import { sameSet } from './k3a-cases.mjs'
import { core, coreConstants, membersOf } from './surface.mjs'

/** The top-level union members of a type text (an array type is read as its element). */
const unionOf = (type) => splitTop(elementType(type) ?? type.trim(), '|').map((p) => p.text.trim())

export function registerManagedAskContractCases() {
  const c = () => { needDeclarations(core()); return core() }

  caseTest('K3a-ASK', 'exports', `${MANAGED.index} re-exports ${MANAGED.exports.join(', ')} from ./ask-card.js and none of ${MANAGED.removed.join(', ')}`, () => {
    const text = blankComments(c().texts.get(MANAGED.index) ?? '')
    const exported = [...text.matchAll(MANAGED.reExport)].flatMap((m) => m[1].split(',').map((s) => s.trim()).filter(Boolean))
    assert.deepEqual(MANAGED.exports.filter((n) => !exported.includes(n)), [], 'not re-exported; it re-exports ' + JSON.stringify(exported))
    assert.deepEqual(MANAGED.removed.filter((n) => exported.includes(n)), [], 'a removed type is still re-exported')
    for (const name of MANAGED.exports) assert.ok((c().m.decls.get(name) ?? []).some((d) => d.file === MANAGED.file), `${name} is not declared in ${MANAGED.file}`)
  })
  caseTest('K3a-ASK', 'removed declarations', `no contract file declares ${MANAGED.removed.join(', ')}`, () => {
    assert.deepEqual(MANAGED.removed.filter((name) => (c().m.decls.get(name) ?? []).length > 0), [])
  })
  caseTest('K3a-ASK', 'no ui.asks', `${TYPES.fishballUi} has no ${MANAGED.group} member (the permission cards are removed, R2)`, () => {
    assert.equal(membersOf(c(), TYPES.fishballUi).has(MANAGED.group), false)
  })
  // R2: the card-only approval words went with the permission cards; the persona's decision words stay, with no escalate.
  // H3 (the lead's update g, 2026-11-30): APPROVAL keeps risk {low, high} for the high-risk gate; still no escalate,
  // argumentsStatus or refusal (the permission cards' words).
  caseTest('K3a-ASK', 'APPROVAL', `core's APPROVAL is exactly {decision: {${MANAGED.approvalDecisions.join(', ')}}, risk: {${MANAGED.approvalRisks.join(', ')}}}: no escalate, argumentsStatus or refusal`, async () => {
    const { APPROVAL } = await coreConstants()
    assert.deepEqual(Object.keys(APPROVAL).sort(), [MANAGED.approvalKey, MANAGED.riskKey].sort())
    assert.deepEqual(Object.values(APPROVAL[MANAGED.approvalKey]).sort(), [...MANAGED.approvalDecisions].sort())
    assert.deepEqual(Object.values(APPROVAL[MANAGED.riskKey]).sort(), [...MANAGED.approvalRisks].sort())
    assert.ok(Object.isFrozen(APPROVAL) && Object.isFrozen(APPROVAL[MANAGED.approvalKey]) && Object.isFrozen(APPROVAL[MANAGED.riskKey]))
  })
  caseTest('K3a-ASK', 'AskCardFrame', `${MANAGED.frame}.cards holds ${MANAGED.questionCard} only`, () => {
    sameSet(unionOf(membersOf(c(), MANAGED.frame).get(MANAGED.cards).type), [MANAGED.questionCard], 'cards')
  })
}
