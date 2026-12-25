/**
 * Requirement (4), the DSH targets on Connections (PLAN-MULTI §3.1, SEAM_TARGETS routes, Q07): the list (one
 * card per target, in list order; "No DSH targets" when empty), the Add DSH panel with the MCP URL rule (https,
 * http only on localhost / 127.0.0.1 / [::1], no user or password), the parent card (MCP URL read-only, its token
 * saved under DSH_AGENT_TOKEN), an added target's card that folds open from its head (its token saved under its
 * own reference), a URL change and Remove that ask for confirmation first, and Connect / Retry / Cancel posting
 * {targetId} to their routes.
 *
 * Techniques: EP (list size; parent vs remote card), DT (Add URL partitions → posted or the phrase; change ×
 * confirmed / cancelled), ST (a remote card folded → open → folded), UC (the token write).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { credentialNamesOf } from '../support/targets-oracle.mjs'
import { FIXTURE, MARK, ROUTE, TAB, TARGET, WORD, freshToken, parentView, viewOf } from './constants.mjs'
import { settingsPage, show, textOf } from './page.mjs'

const A = () => viewOf(TARGET.idA)
const B = () => viewOf(TARGET.idB, { order: 2, url: FIXTURE.newRemoteUrl })
/** A route answer that asks for confirmation until the body confirms (Q07). */
const confirming = (body) => (body?.[TARGET.field.confirmed] === true ? { status: ROUTE.ok, json: { ok: true } } : { status: TARGET.http.conflict, json: { ok: false, code: TARGET.refusal.confirmationRequired } })

async function targetsPage(t, targets, answers = {}) {
  const page = await settingsPage(t, {}, null)
  page.world.targets = targets
  Object.assign(page.world.answers, answers)
  await page.selectTab(TAB.connections)
  const card = (id) => page.byAttr(MARK.target, id)[0]
  const inCard = (id, mark) => page.within(card(id), (n) => n.props[mark] !== undefined)[0]
  const head = (id) => page.within(card(id), (n) => n.props['aria-expanded'] !== undefined)[0]
  /** Folds a remote card open or shut from its head, by keyboard as a user would. */
  const fold = async (id) => { head(id).props.onKeyDown({ key: 'Enter', preventDefault() {} }); await page.settled() }
  const dialog = () => page.find((n) => n.props.role === 'dialog', page.all())[0]
  const answerDialog = async (confirm) => {
    const buttons = page.within(dialog(), (n) => n.tag === 'button' && textOf(n).trim() !== '')
    await page.press(confirm ? buttons.find((b) => b.props[MARK.confirm]) : buttons.find((b) => !b.props[MARK.confirm]))
  }
  return { page, card, inCard, head, fold, dialog, answerDialog }
}

export function registerTargetCases() {
  for (const [part, targets] of [['empty', []], ['parent and two', [parentView(), A(), B()]]]) {
    caseTest('SET4-TGT-EP-01', part, 'GET api/fishball/targets lists ' + part + ' → one card per target, in list order' + (targets.length ? '' : '; the empty line "No DSH targets"'), async (t) => {
      const { page } = await targetsPage(t, targets)
      assert.deepEqual(page.byAttr(MARK.target).map((n) => n.props[MARK.target]), targets.map((v) => v.targetId))
      assert.equal(page.text([page.byAttr(MARK.targets)[0]]).includes(WORD.noTargets), targets.length === 0)
    })
  }

  for (const [part, url, phrase] of [
    ['not a URL', 'remote.test/api/agent/mcp', WORD.invalid.notUrl],
    ['http on a remote host', FIXTURE.insecureMcpUrl, WORD.invalid.useHttps],
    ['user and password', 'https://user:secret@remote.test/api/agent/mcp', WORD.invalid.noUser],
    ['http on 127.0.0.1', FIXTURE.loopbackMcpUrl, null],
    ['https', FIXTURE.remoteUrl, null],
  ]) {
    caseTest('SET4-TGT-DT-01', part, 'Add DSH, MCP URL ' + show(url) + ' → ' + (phrase ? 'the phrase ' + show(phrase) + ', nothing posted' : 'POST {url} to the add route, then the list is read again'), async (t) => {
      const { page } = await targetsPage(t, [])
      await page.press(page.byAttr(MARK.addOpen)[0])
      const input = page.byAttr(MARK.addUrl)[0]
      assert.ok(page.shown(input), 'the Add DSH panel did not open')
      await page.type(input, url)
      const reads = page.world.fetches.filter((f) => f.path.endsWith(ROUTE.targets.list)).length
      page.byAttr(MARK.addForm)[0].props.onSubmit({ preventDefault() {} })
      await page.settled()
      assert.deepEqual(page.posts(ROUTE.targets.add), phrase ? [] : [{ [TARGET.field.url]: url }])
      if (phrase) assert.deepEqual(page.phrases(page.byAttr(MARK.addForm)[0]), [phrase])
      else assert.ok(page.world.fetches.filter((f) => f.path.endsWith(ROUTE.targets.list)).length > reads, 'the list was not read again')
    })
  }

  caseTest('SET4-TGT-EP-02', 'parent card', 'the parent card shows its MCP URL read-only (no URL field), no Remove, and its own token field', async (t) => {
    const p = await targetsPage(t, [parentView()])
    assert.ok(p.page.text([p.card(TARGET.parentId)]).includes(FIXTURE.parentUrl), 'the MCP URL is not shown')
    assert.equal(p.inCard(TARGET.parentId, MARK.targetUrl), undefined, 'the parent URL is editable')
    assert.equal(p.inCard(TARGET.parentId, MARK.remove), undefined, 'the parent can be removed')
    assert.ok(p.page.shown(p.inCard(TARGET.parentId, MARK.targetToken)), 'no token field')
  })
  caseTest('SET4-TGT-ST-01', 'remote card folds', 'an added target\'s card starts folded (URL field hidden); its head opens it and closes it again', async (t) => {
    const p = await targetsPage(t, [A()])
    const open = () => [p.head(TARGET.idA).props['aria-expanded'], p.page.shown(p.inCard(TARGET.idA, MARK.targetUrl))]
    assert.deepEqual(open(), [false, false])
    await p.fold(TARGET.idA)
    assert.deepEqual(open(), [true, true])
    await p.fold(TARGET.idA)
    assert.deepEqual(open(), [false, false])
  })

  for (const [part, view, ref] of [['parent', parentView, () => TARGET.parentRef], ['remote', A, () => credentialNamesOf(A()).tokenRef]]) {
    caseTest('SET4-TGT-UC-01', part, 'a token typed in the ' + part + ' card and saved is written once, trimmed, under ' + (part === 'parent' ? 'DSH_AGENT_TOKEN' : 'the target\'s own reference') + '; the field is blank again; the value is never rendered, fetched or put in the settings', async (t) => {
      const p = await targetsPage(t, [view()])
      const id = view().targetId
      if (part === 'remote') await p.fold(id)
      const value = freshToken()
      await p.page.type(p.inCard(id, MARK.targetToken), ' ' + value + ' ')
      await p.page.press(p.page.control(p.card(id), MARK.save))
      assert.deepEqual(p.page.world.credentialSets.map((c) => [c.ref, c.value]), [[ref(), value]])
      assert.equal(p.inCard(id, MARK.targetToken).props.value, '')
      assert.equal(p.page.visibleStrings().some((s) => s.includes(value)), false, 'rendered')
      assert.equal(p.page.world.fetches.some((f) => (f.body ?? '').includes(value) || f.url.includes(value)), false, 'fetched')
      assert.deepEqual(p.page.writes(), [])
    })
  }

  for (const [part, confirm] of [['remove confirmed', true], ['remove cancelled', false], ['URL change confirmed', true]]) {
    const isUrl = part.startsWith('URL')
    const route = isUrl ? ROUTE.targets.url : ROUTE.targets.remove
    const body = isUrl ? { [TARGET.idField]: TARGET.idA, [TARGET.field.url]: FIXTURE.newRemoteUrl } : { [TARGET.idField]: TARGET.idA }
    caseTest('SET4-TGT-DT-02', part, (isUrl ? 'saving a new MCP URL' : 'Remove') + ' asks for confirmation in a dialog before anything is confirmed; ' + (confirm ? 'confirming posts ' + show({ ...body, confirmed: true }) + ' once' : 'cancelling posts nothing confirmed'), async (t) => {
      const p = await targetsPage(t, [A()], { [route]: confirming })
      await p.fold(TARGET.idA)
      if (isUrl) {
        await p.page.type(p.inCard(TARGET.idA, MARK.targetUrl), FIXTURE.newRemoteUrl)
        await p.page.press(p.page.control(p.card(TARGET.idA), MARK.save))
      } else await p.page.press(p.inCard(TARGET.idA, MARK.remove))
      assert.ok(p.dialog(), 'no confirmation dialog')
      const confirmed = () => p.page.posts(route).filter((b) => b?.[TARGET.field.confirmed] === true)
      assert.deepEqual(confirmed(), [], 'confirmed before the user confirmed')
      await p.answerDialog(confirm)
      assert.deepEqual(confirmed(), confirm ? [{ ...body, [TARGET.field.confirmed]: true }] : [])
      assert.equal(p.dialog(), undefined, 'the dialog stayed open')
    })
  }

  // A URL change retires the target's epoch and its token reference: the new token belongs to the new address alone.
  const moved = () => viewOf(TARGET.idA, { endpointEpoch: B().endpointEpoch, url: FIXTURE.newRemoteUrl })
  for (const [part, url, outcome] of [
    ['confirmed', 'confirm', 'the token is written once, under the new endpoint\'s reference, after the change'],
    ['cancelled', 'cancel', 'no token is written, nothing reads as saved and both fields keep their text'],
    ['refused', 'refuse', 'no token is written; the refusal shows at the URL'],
  ]) {
    caseTest('SET4-TGT-DT-03', part, 'a new MCP URL and a new token in one Save, the change ' + part + ' → ' + outcome, async (t) => {
      let p
      const written = () => p.page.world.credentialSets.map((c) => [c.ref, c.value])
      const early = []
      const answer = (body) => {
        early.push(...written())
        if (url === 'refuse') return { status: TARGET.http.conflict, json: { ok: false, code: TARGET.refusal.targetDuplicate } }
        const result = confirming(body)
        if (result.json.ok) p.page.world.targets = [moved()]
        return result
      }
      assert.notEqual(credentialNamesOf(A()).tokenRef, credentialNamesOf(moved()).tokenRef, 'harness: two references')
      p = await targetsPage(t, [A()], { [ROUTE.targets.url]: answer })
      await p.fold(TARGET.idA)
      const value = freshToken()
      await p.page.type(p.inCard(TARGET.idA, MARK.targetUrl), FIXTURE.newRemoteUrl)
      await p.page.type(p.inCard(TARGET.idA, MARK.targetToken), value)
      await p.page.press(p.page.control(p.card(TARGET.idA), MARK.save))
      if (url !== 'refuse') await p.answerDialog(url === 'confirm')
      await p.page.settled()
      assert.deepEqual(early, [], 'the token was written while the old address was in force')
      assert.deepEqual(written(), url === 'confirm' ? [[credentialNamesOf(moved()).tokenRef, value]] : [])
      if (url === 'confirm') return
      assert.equal(p.inCard(TARGET.idA, MARK.targetUrl).props.value, FIXTURE.newRemoteUrl)
      assert.equal(p.inCard(TARGET.idA, MARK.targetToken).props.value, value)
      assert.ok(p.page.shown(p.page.control(p.card(TARGET.idA), MARK.save)), 'Save went away as if it were saved')
    })
  }

  for (const [part, mark, route, view] of [
    ['connect', MARK.begin, ROUTE.targets.connect, B],
    ['retry', MARK.retry, ROUTE.targets.retry, B],
    ['cancel', MARK.cancel, ROUTE.targets.cancel, () => viewOf(TARGET.idB, { order: 2, control: TARGET.control.cancel, state: TARGET.state.connecting, connect: { state: 'authorizing', code: null } })],
  ]) {
    caseTest('SET4-TGT-UC-02', part, 'pressing ' + part + ' on card B posts {targetId: B} to ' + route + ' and nothing for A', async (t) => {
      const p = await targetsPage(t, [A(), view()], { [ROUTE.targets.connect]: () => ({ status: ROUTE.ok, json: { outcome: 'authorized' } }) })
      await p.fold(TARGET.idB)
      await p.page.press(p.inCard(TARGET.idB, mark))
      assert.deepEqual(p.page.posts(route), [{ [TARGET.idField]: TARGET.idB }])
    })
  }
}
