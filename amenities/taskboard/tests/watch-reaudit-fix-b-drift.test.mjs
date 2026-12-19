// Re-audit fix B: timezone-only Host drift repair, anchor-date tolerance, and RRULE/title/prompt drift still repaired.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeWatch, clone, coordinatorHarness, failed, makeWatchInput, ok } from './watch-reaudit-fix-helpers.mjs'

const NEW_YORK = 'America/New_York'
const NZ = 'Pacific/Auckland'

function shiftedAnchorDate(rrule) {
  return rrule.replace(/^(DTSTART;TZID=[^:]+:)(\d{4})(\d{2})(\d{2})(T\d{6})$/m, (_line, head, y, m, d, tail) => {
    const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
    date.setUTCDate(date.getUTCDate() + 2)
    const next = String(date.getUTCFullYear()).padStart(4, '0')
      + String(date.getUTCMonth() + 1).padStart(2, '0')
      + String(date.getUTCDate()).padStart(2, '0')
    return head + next + tail
  })
}

async function newYorkWatch(t) {
  const input = makeWatchInput({
    schedule: { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '21:00' }, timeZone: NEW_YORK },
    waitFor: 'NY timezone drift watch',
    stop: { whenReplyReceived: true },
  })
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input, extra: { title: 'NY timezone drift watch' } })
  const original = clone(h.records.get(a.scheduleId))
  assert.match(original.rrule, /^DTSTART;TZID=America\/New_York:/, 'precondition: compiled timing uses the board TZID')
  assert.ok(original.rrule.split('\n').length >= 2)
  assert.match(original.rrule.split('\n')[1], /^RRULE:/)
  return { h, a, original, input }
}

test('B1 timezone-only Host drift: reconcile issues schedule.edit timing with the board TZID and same local start/RRULE', async (t) => {
  const { h, a, original } = await newYorkWatch(t)
  const drifted = original.rrule.replace('TZID=' + NEW_YORK, 'TZID=' + NZ)
  assert.notEqual(drifted, original.rrule)
  assert.equal(drifted.split('\n')[0].replace(/^DTSTART;TZID=[^:]+:/, ''), original.rrule.split('\n')[0].replace(/^DTSTART;TZID=[^:]+:/, ''), 'same local start')
  assert.equal(drifted.split('\n')[1], original.rrule.split('\n')[1], 'same RRULE line')
  h.setRecord(a.scheduleId, { rrule: drifted })
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  ok(rc, 'reconcile timezone-only drift')
  const updates = h.callsOf('edit').filter((args) => args[0]?.action === 'update')
  const timingEdit = updates.find((args) => args[0]?.patch?.timing)
  assert.ok(timingEdit, 'timezone-only drift must issue a timing edit: ' + JSON.stringify(h.callsOf('edit')))
  assert.equal(timingEdit.length, 1, 'repair edit is a silent one-argument call')
  assert.equal(timingEdit[0].id, a.scheduleId)
  const repaired = timingEdit[0].patch.timing.rrule
  assert.equal(typeof repaired, 'string')
  assert.match(repaired, /^DTSTART;TZID=America\/New_York:/, 'repaired DTSTART TZID is America/New_York')
  assert.equal(repaired.split('\n')[0].replace(/^DTSTART;TZID=[^:]+:/, ''), original.rrule.split('\n')[0].replace(/^DTSTART;TZID=[^:]+:/, ''), 'same local start time')
  assert.equal(repaired.split('\n')[1], original.rrule.split('\n')[1], 'RRULE line preserved')
  assert.equal(h.records.get(a.scheduleId).rrule, original.rrule, 'Host entry repaired to board timing')
})

test('B2 anchor-date-only DTSTART difference with same TZID/local time/RRULE never triggers a timing edit', async (t) => {
  const { h, a, original } = await newYorkWatch(t)
  const anchorOnly = shiftedAnchorDate(original.rrule)
  assert.notEqual(anchorOnly, original.rrule, 'precondition: anchor date actually differs')
  assert.equal(anchorOnly.split('\n')[1], original.rrule.split('\n')[1], 'same RRULE line')
  h.setRecord(a.scheduleId, { rrule: anchorOnly })
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  ok(rc, 'reconcile anchor-date-only drift')
  const timingEdits = h.callsOf('edit').filter((args) => args[0]?.action === 'update' && args[0]?.patch?.timing)
  assert.equal(timingEdits.length, 0, 'anchor-date-only change must not trigger timing edit: ' + JSON.stringify(h.callsOf('edit')))
  assert.equal(h.records.get(a.scheduleId).rrule, anchorOnly, 'Host entry left with its own anchor date')
})

test('B3 RRULE drift still repairs timing; title-only and prompt-only drift still repair', async (t) => {
  const { h, a, original } = await newYorkWatch(t)

  // RRULE drift (different cadence rule line, same DTSTART).
  const ruleDrift = original.rrule.split('\n')[0] + '\nRRULE:FREQ=DAILY;BYHOUR=10,12;BYMINUTE=0'
  h.setRecord(a.scheduleId, { rrule: ruleDrift })
  h.clearCalls()
  const rcRule = await h.coordinator.reconcile()
  ok(rcRule, 'reconcile RRULE drift')
  const ruleEdits = h.callsOf('edit').filter((args) => args[0]?.action === 'update' && args[0]?.patch?.timing)
  assert.ok(ruleEdits.length >= 1, 'RRULE drift repaired with timing edit')
  assert.equal(ruleEdits[0][0].patch.timing.rrule, original.rrule, 'timing repaired back to board cadence')
  assert.equal(h.records.get(a.scheduleId).rrule, original.rrule)

  // Title-only drift.
  h.setRecord(a.scheduleId, { title: 'Drifted host title', prompt: original.prompt })
  h.clearCalls()
  const rcTitle = await h.coordinator.reconcile()
  ok(rcTitle, 'reconcile title drift')
  const titleEdits = h.callsOf('edit').filter((args) => args[0]?.action === 'update')
  const titleRepair = titleEdits.find((args) => args[0]?.patch?.title !== undefined)
  assert.ok(titleRepair, 'title drift repaired: ' + JSON.stringify(h.callsOf('edit')))
  assert.equal(titleRepair[0].patch.title, original.title)
  assert.equal(h.records.get(a.scheduleId).title, original.title)

  // Prompt-only drift.
  h.setRecord(a.scheduleId, { title: original.title, prompt: '[fishball-watch] watch_id=' + a.watchId + '\ndrifted prompt body' })
  h.clearCalls()
  const rcPrompt = await h.coordinator.reconcile()
  ok(rcPrompt, 'reconcile prompt drift')
  const promptEdits = h.callsOf('edit').filter((args) => args[0]?.action === 'update')
  const promptRepair = promptEdits.find((args) => args[0]?.patch?.prompt !== undefined)
  assert.ok(promptRepair, 'prompt drift repaired: ' + JSON.stringify(h.callsOf('edit')))
  assert.equal(promptRepair[0].patch.prompt, original.prompt)
  assert.equal(h.records.get(a.scheduleId).prompt, original.prompt)
})
