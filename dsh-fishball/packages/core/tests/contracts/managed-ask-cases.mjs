/**
 * Phase 2 contract rows (the user approved widening the frozen K3 contract, 2026-11-28): managed
 * sessions' questions and plan reviews as ask cards beside permission cards (core contracts
 * ask-card.d.ts, ui.d.ts, index.d.ts). Requirements C1–C5 relayed by the lead the same day; the
 * implementation was not read. Black box: declaration text only, through the K3 reader.
 *
 * Case id K3a-ASK; techniques: EP over the exported names and each answer branch; decision table
 * over PlanReviewAnswer's `approve` literal → its members; the backward-compatible AskCard and
 * AskCardAnswer rows are regression rows (unchanged member sets).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { elementType, member, needDeclarations } from './contracts.mjs'
import { blankComments, splitTop } from './declarations.mjs'
import { MANAGED, TYPES } from './k3a-constants.mjs'
import { sameSet } from './k3a-cases.mjs'
import { core, functionType, literalMember, membersOf } from './surface.mjs'

// ================================================================ Phase 2: managed questions and plan reviews (K3 widened 2026-11-28)
/** The members of a type, by name. */
const namesOf = (c, type) => [...membersOf(c, type).keys()]
/** The interface declaration of `name` (asserted). */
function interfaceOf(c, name) {
  const found = (c.m.decls.get(name) ?? []).find((d) => d.kind === 'interface')
  assert.ok(found, `${name} is not declared as an interface`)
  return found
}
/** The raw text of the type alias `name` (asserted). */
function aliasOf(c, name) {
  const found = (c.m.decls.get(name) ?? []).find((d) => d.kind === 'alias')
  assert.ok(found, `${name} is not declared as a type alias`)
  return found.raw
}
/** The top-level union members of a type text (an array type is read as its element). */
const unionOf = (type) => splitTop(elementType(type) ?? type.trim(), '|').map((p) => p.text.trim())
/** {name: optional} of a member map. */
/** The literal values of a type text, asserting every leaf is a literal. */
function literalsOf(c, type) {
  const leaves = c.m.leaves(type)
  assert.deepEqual(leaves.filter((l) => l.literal === undefined).map((l) => l.other), [], `${type} is not a literal union`)
  return leaves.map((l) => l.literal)
}
const optionality = (members) => Object.fromEntries([...members.values()].map((m) => [m.name, m.optional]))

export function registerManagedAskContractCases() {
  const c = () => { needDeclarations(core()); return core() }
  const asks = () => membersOf(c(), member(membersOf(c(), TYPES.fishballUi), MANAGED.group, { method: false }).type)

  // C1: the public index
  caseTest('K3a-ASK', 'exports', `${MANAGED.index} re-exports ${MANAGED.exports.join(', ')} from ./ask-card.js, each declared in ${MANAGED.file}`, () => {
    const text = blankComments(c().texts.get(MANAGED.index) ?? '')
    const exported = [...text.matchAll(MANAGED.reExport)].flatMap((m) => m[1].split(',').map((s) => s.trim()).filter(Boolean))
    assert.deepEqual(MANAGED.exports.filter((n) => !exported.includes(n)), [], 'not re-exported; it re-exports ' + JSON.stringify(exported))
    for (const name of MANAGED.exports) assert.ok((c().m.decls.get(name) ?? []).some((d) => d.file === MANAGED.file), `${name} is not declared in ${MANAGED.file}`)
  })

  // C2: ManagedAskCard extends AskCard by exactly kind and questions; AskCard / AskCardAnswer unchanged
  caseTest('K3a-ASK', 'AskCard unchanged', `${MANAGED.askCard} has exactly its 13 fields (no kind, no questions)`, () => {
    sameSet(namesOf(c(), MANAGED.askCard), MANAGED.askCardFields, MANAGED.askCard)
  })
  caseTest('K3a-ASK', 'AskCardAnswer unchanged', `${MANAGED.askAnswer} is {choice: allow | reject, text?: string}`, () => {
    const members = membersOf(c(), MANAGED.askAnswer)
    assert.deepEqual(optionality(members), { [MANAGED.answerFields.choice]: false, [MANAGED.answerFields.text]: true })
    sameSet(literalsOf(c(), members.get(MANAGED.answerFields.choice).type), MANAGED.answerFields.choices, 'choice')
    assert.equal(members.get(MANAGED.answerFields.text).type.trim(), MANAGED.string)
  })
  caseTest('K3a-ASK', 'ManagedAskCard', `${MANAGED.managedCard} extends ${MANAGED.askCard} and itself declares exactly kind and questions`, () => {
    const decl = interfaceOf(c(), MANAGED.managedCard)
    assert.deepEqual(decl.extends, [MANAGED.askCard])
    sameSet(decl.members.map((m) => m.name), Object.values(MANAGED.added), 'own members')
    sameSet(namesOf(c(), MANAGED.managedCard), [...MANAGED.askCardFields, ...Object.values(MANAGED.added)], 'all members')
    for (const name of Object.values(MANAGED.added)) assert.equal(membersOf(c(), MANAGED.managedCard).get(name).optional, false, name + ' is optional')
  })
  caseTest('K3a-ASK', 'kind', `${MANAGED.managedCard}.kind is exactly ${MANAGED.kinds.join(' | ')}`, () => {
    sameSet(literalsOf(c(), membersOf(c(), MANAGED.managedCard).get(MANAGED.added.kind).type), MANAGED.kinds, 'kind')
  })
  caseTest('K3a-ASK', 'questions', `${MANAGED.managedCard}.questions is a readonly array of ${MANAGED.question} & {detail?: string}`, () => {
    const type = membersOf(c(), MANAGED.managedCard).get(MANAGED.added.questions).type.trim()
    assert.match(type, MANAGED.readonly, 'questions is not a readonly array: ' + type)
    const item = elementType(type)
    assert.ok(item, 'questions is not an array: ' + type)
    assert.ok(splitTop(item, '&').map((p) => p.text.trim()).includes(MANAGED.question), `the item is not ${MANAGED.question} & …: ${item}`)
    const members = membersOf(c(), item)
    sameSet([...members.keys()], [...MANAGED.questionFields, MANAGED.detail], 'question item')
    assert.equal(members.get(MANAGED.detail).optional, true, 'detail is required')
    assert.equal(members.get(MANAGED.detail).type.trim(), MANAGED.string)
  })

  // C3: the managed answers
  caseTest('K3a-ASK', 'ManagedAskAnswer', `${MANAGED.managedAnswer} = ${MANAGED.questionAnswer} | ${MANAGED.planAnswer}`, () => {
    sameSet(unionOf(aliasOf(c(), MANAGED.managedAnswer)), [MANAGED.questionAnswer, MANAGED.planAnswer], MANAGED.managedAnswer)
  })
  caseTest('K3a-ASK', 'ManagedQuestionAnswer', `${MANAGED.questionAnswer} is {answers: readonly {id, selected: readonly string[], custom?: string}[]}`, () => {
    const members = membersOf(c(), MANAGED.questionAnswer)
    assert.deepEqual(optionality(members), { [MANAGED.answers]: false })
    const item = membersOf(c(), elementType(members.get(MANAGED.answers).type) ?? '')
    assert.deepEqual(optionality(item), Object.fromEntries([...MANAGED.answerItem.required.map((n) => [n, false]), ...MANAGED.answerItem.optional.map((n) => [n, true])]))
    const [id, selected] = MANAGED.answerItem.required
    assert.equal(item.get(id).type.trim(), MANAGED.string)
    assert.equal(elementType(item.get(selected).type), MANAGED.string, 'selected is ' + item.get(selected).type)
    assert.equal(item.get(MANAGED.answerItem.optional[0]).type.trim(), MANAGED.string)
  })
  caseTest('K3a-ASK', 'PlanReviewAnswer', `${MANAGED.planAnswer} is {approve: true} | {approve: false, feedback?: string}`, () => {
    const branches = splitTop(aliasOf(c(), MANAGED.planAnswer), '|').map((p) => membersOf(c(), p.text.trim()))
    const byApprove = Object.fromEntries(branches.map((m) => [literalMember(c(), m, MANAGED.approve), optionality(m)]))
    assert.deepEqual(byApprove, MANAGED.planBranches)
    const rejecting = branches.find((m) => m.has(MANAGED.feedback))
    assert.equal(rejecting.get(MANAGED.feedback).type.trim(), MANAGED.string)
  })

  // C4: ui.asks reads and answers both card kinds (the arity rows are K3a-UI asks)
  caseTest('K3a-ASK', 'ui.asks.list', `ui.asks.list() returns readonly (${MANAGED.askCard} | ${MANAGED.managedCard})[]`, () => {
    const returns = member(asks(), MANAGED.list).returns.trim()
    assert.match(returns, MANAGED.readonly, 'not readonly: ' + returns)
    sameSet(unionOf(returns), [MANAGED.askCard, MANAGED.managedCard], 'list element')
  })
  caseTest('K3a-ASK', 'ui.asks.onChange', `ui.asks.onChange's listener takes readonly (${MANAGED.askCard} | ${MANAGED.managedCard})[]`, () => {
    const [listener] = member(asks(), MANAGED.onChange).params
    const fn = functionType(c(), listener?.type)
    assert.ok(fn, 'the listener is typed ' + listener?.type)
    const [cards] = fn.params
    assert.match(cards?.type ?? '', MANAGED.readonly, 'not readonly: ' + cards?.type)
    sameSet(unionOf(cards.type), [MANAGED.askCard, MANAGED.managedCard], 'listener cards')
  })
  caseTest('K3a-ASK', 'ui.asks.answer', `ui.asks.answer(handle: string, answer: ${MANAGED.askAnswer} | ${MANAGED.managedAnswer})`, () => {
    const [handle, answer] = member(asks(), MANAGED.answer).params
    assert.equal(handle?.type.trim(), MANAGED.string)
    sameSet(unionOf(answer?.type ?? ''), [MANAGED.askAnswer, MANAGED.managedAnswer], 'answer')
  })

  // C5: the SSE frame
  caseTest('K3a-ASK', 'AskCardFrame', `${MANAGED.frame}.cards holds ${MANAGED.askCard}, ${MANAGED.managedCard} and ${MANAGED.questionCard}`, () => {
    sameSet(unionOf(membersOf(c(), MANAGED.frame).get(MANAGED.cards).type), [MANAGED.askCard, MANAGED.managedCard, MANAGED.questionCard], 'cards')
  })
}
