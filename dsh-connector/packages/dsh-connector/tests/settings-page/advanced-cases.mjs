/**
 * Advanced (README.md "Advanced"): the approval page card and the safety limits card, both staged (Discard / Save
 * appear on an edit; Save validates, then writes the card's changes in one mutate). Techniques: BVA / EP of the
 * approval port (0–65535, empty = default), a decision table of the DSH name (inner spaces kept, blank clears), BVA
 * of the limits (whole numbers ≥ 1), state transitions (edit → Discard; a refused write keeps the draft).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { set, stagedCard, unset } from '../support/staged.mjs'
import { openPlugin } from './page.mjs'

/** Fixture: the row's value as DSH serves it (every limit has its default value). */
const SAVED = Object.freeze({
  approval: Object.freeze({ port: 47616, dshName: 'Office' }),
  maxQueuedInputs: 200, argumentExcerptBytes: 8192, maxMessageBytes: 65536, readSessionMessages: 12, readSessionBytes: 12288, approvalPendingPerClient: 16,
})
/** Security review 2026-12-08 F1: the approval page's pending requests per client id (default 16, a whole number of at least 1). */
const PENDING_LIMIT = 'approvalPendingPerClient'
const PENDING_DEFAULT = 16
const PORT = Object.freeze({ min: 0, max: 65535 })

async function advanced(t, sdk, connector = SAVED) {
  const { w, v } = await openPlugin(t, sdk, { tab: 'advanced', connector })
  const byLabel = (card, name) => v.field(name, card)
  const byLimit = (card, name) => v.one(v.byAttr(PAGE.attr.limit, name, card), 'limit ' + name)
  return {
    w, v,
    approval: stagedCard(w, v, PAGE.card.approval, WORLD.ns.connector, byLabel),
    limits: stagedCard(w, v, PAGE.card.limits, WORLD.ns.connector, byLimit),
  }
}

export function registerAdvancedCases(sdk) {
  for (const [typed, ops] of [
    [String(PORT.min), [set(PAGE.path.port, PORT.min)]],
    [String(PORT.max), [set(PAGE.path.port, PORT.max)]],
    ['', [unset(PAGE.path.port)]],
  ]) {
    caseTest(sdk, 'SET-ADV-BVA-01', 'port ' + JSON.stringify(typed), `approval port "${typed}" → Save writes ${JSON.stringify(ops)}`, async (t) => {
      const c = (await advanced(t, sdk)).approval
      await c.type(WORD.port, typed)
      await c.save()
      assert.deepEqual(c.writes(), [ops])
    })
  }
  for (const typed of [String(PORT.min - 1), String(PORT.max + 1), '1.5', 'abc']) {
    caseTest(sdk, 'SET-ADV-BVA-01', 'port ' + typed, `approval port "${typed}" → "${WORD.invalid.range(PORT.min, PORT.max)}" under the field, nothing written`, async (t) => {
      const c = (await advanced(t, sdk)).approval
      await c.type(WORD.port, typed)
      assert.deepEqual(c.phrases(), [WORD.invalid.range(PORT.min, PORT.max)], 'on blur')
      await c.save()
      assert.deepEqual(c.writes(), [])
    })
  }

  for (const [label, saved, typed, ops] of [
    ['inner spaces kept', SAVED.approval.dshName, 'Lab  DSH 2', [set(PAGE.path.dshName, 'Lab  DSH 2')]],
    ['blank clears', SAVED.approval.dshName, '   ', [unset(PAGE.path.dshName)]],
    ['empty clears', SAVED.approval.dshName, '', [unset(PAGE.path.dshName)]],
  ]) {
    caseTest(sdk, 'SET-ADV-DT-01', 'DSH name ' + label, `DSH name saved "${saved}", typed ${JSON.stringify(typed)} → Save writes ${JSON.stringify(ops)}`, async (t) => {
      const c = (await advanced(t, sdk)).approval
      await c.type(WORD.dshName, typed)
      await c.save()
      assert.deepEqual(c.writes(), [ops])
    })
  }

  caseTest(sdk, 'SET-ADV-ST-01', 'port and name', 'the port and the DSH name edited together → one Save, one write of both; ✓ Saved, no Save left', async (t) => {
    const c = (await advanced(t, sdk)).approval
    await c.type(WORD.port, '47620')
    await c.type(WORD.dshName, 'Lab')
    await c.save()
    assert.deepEqual(c.writes(), [[set(PAGE.path.port, 47620), set(PAGE.path.dshName, 'Lab')]])
    assert.deepEqual([c.saved(), c.dirty()], [true, false])
  })

  for (const [typed, ok] of [['0', false], ['1', true], ['', false], ['abc', false], ['2.5', false]]) {
    caseTest(sdk, 'SET-ADV-BVA-02', 'limit ' + JSON.stringify(typed), `a limit "${typed}" → ${ok ? 'saved as a number' : '"' + WORD.invalid.n1 + '", nothing written'}`, async (t) => {
      const c = (await advanced(t, sdk)).limits
      await c.type(PAGE.limits[0], typed)
      await c.save()
      assert.deepEqual(c.writes(), ok ? [[set([PAGE.limits[0]], Number(typed))]] : [])
      if (!ok) assert.deepEqual(c.phrases(), [WORD.invalid.n1])
    })
  }

  caseTest(sdk, 'SET-ADV-ST-02', 'limits', 'two limits edited → Save writes both as numbers in one mutate; an edit then Discard restores the saved value and writes nothing', async (t) => {
    const c = (await advanced(t, sdk)).limits
    await c.type(PAGE.limits[0], '150')
    await c.discard()
    assert.deepEqual([c.input(PAGE.limits[0]).props.value, c.dirty(), c.writes()], [String(SAVED.maxQueuedInputs), false, []])
    await c.type(PAGE.limits[0], '300')
    await c.type(PAGE.limits[3], '20')
    await c.save()
    assert.deepEqual(c.writes(), [[set([PAGE.limits[0]], 300), set([PAGE.limits[3]], 20)]])
  })

  caseTest(sdk, 'SET-ADV-ST-03', 'refused', 'a refused write shows the failure line under the card and keeps the draft dirty; the next Save lands', async (t) => {
    const { w, approval: c } = await advanced(t, sdk)
    w.refuseNext()
    await c.type(WORD.port, '47621')
    await c.save()
    assert.ok(c.phrases().includes(WORD.saveFailed), JSON.stringify(c.phrases()))
    assert.equal(c.dirty(), true)
    await c.save()
    assert.equal(w.form().value.approval.port, 47621)
  })

  // ---- approvalPendingPerClient (security review 2026-12-08 F1) ----
  caseTest(sdk, 'SET-ADV-SEC', 'shown', `the Limits card lists ${PENDING_LIMIT} with its saved value ${PENDING_DEFAULT}`, async (t) => {
    const c = (await advanced(t, sdk)).limits
    assert.equal(c.input(PENDING_LIMIT).props.value, String(PENDING_DEFAULT))
  })
  for (const [typed, ok] of [['0', false], ['1', true], ['17', true], ['', false], ['abc', false], ['2.5', false]]) {
    caseTest(sdk, 'SET-ADV-SEC', 'limit ' + JSON.stringify(typed), `${PENDING_LIMIT} "${typed}" → ${ok ? 'saved as a number' : '"' + WORD.invalid.n1 + '", nothing written'}`, async (t) => {
      const c = (await advanced(t, sdk)).limits
      await c.type(PENDING_LIMIT, typed)
      await c.save()
      assert.deepEqual(c.writes(), ok ? [[set([PENDING_LIMIT], Number(typed))]] : [])
      if (!ok) assert.deepEqual(c.phrases(), [WORD.invalid.n1])
    })
  }
  caseTest(sdk, 'SET-ADV-SEC', 'English and Chinese labels', 'the settings page ships an English and a Chinese label and tip for the new limit (cn.limit.approvalPending)', async () => {
    const { readFile } = await import('node:fs/promises')
    const source = await readFile(new URL('../../client.settings-kit.js', import.meta.url), 'utf8')
    for (const key of ['l.cn.limit.approvalPending', 't.cn.limit.approvalPending']) {
      assert.equal(source.split(`"${key}"`).length - 1, 2, `${key} should appear once for EN and once for ZH`)
    }
  })
}
