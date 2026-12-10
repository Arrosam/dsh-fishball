/**
 * HT-ATT: the archive title of owner decision Q6 (ARCHITECTURE.md §7 Q6, §2.2 "the archive title is an event of
 * archiveEvents"): archive-events.js archiveTitle(time) and HISTORY.archive.title {prefix, dateChars}. The title is
 * the fixed text 'Fishball：' (fullwidth colon U+FF1A) and the archive's first turn's date as YYYY-MM-DD in UTC
 * (zero turns: header.createdAt), never model-written, so a re-planned archive keeps its digest whatever the
 * process time zone. Black box: the module is imported bound to the current DSH; expected titles are literals.
 *
 * Techniques: BVA (UTC midnight, year, leap-day and epoch edges, the last four-digit year), EP (process time
 * zones east and west of UTC, a half-hour offset), DT (which time dates the title: zero turns, first turn on
 * another day than createdAt, first and later turns across midnight, falling turn times, a later segment).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { HEADER, REQ, dshVerdict, entry, moduleOf, turn, user } from './b2-fixtures.mjs'

const ACCEPTED = Object.freeze({ create: undefined, stored: undefined })
const archiveModule = () => moduleOf('archive-events')
const titleOf = (date) => REQ.archiveTitle.prefix + date
const ms = (iso) => Date.parse(iso)

/** BVA rows: [row, instant (ISO, UTC), its UTC calendar date]. */
const INSTANTS = Object.freeze([
  ['epoch', '1970-01-01T00:00:00.000Z', '1970-01-01'],
  ['1 ms before the epoch', '1969-12-31T23:59:59.999Z', '1969-12-31'],
  ['last ms of a day', '2026-12-05T23:59:59.999Z', '2026-12-05'],
  ['first ms of the next day', '2026-12-06T00:00:00.000Z', '2026-12-06'],
  ['noon (no edge)', '2026-12-06T12:00:00.000Z', '2026-12-06'],
  ['last ms of a year', '1999-12-31T23:59:59.999Z', '1999-12-31'],
  ['first ms of a year', '2000-01-01T00:00:00.000Z', '2000-01-01'],
  ['last ms of a leap day', '2024-02-29T23:59:59.999Z', '2024-02-29'],
  ['first ms after a leap day', '2024-03-01T00:00:00.000Z', '2024-03-01'],
  ['last ms of Feb 28 in a non-leap century', '2100-02-28T23:59:59.999Z', '2100-02-28'],
  ['first ms of Mar 1 in a non-leap century', '2100-03-01T00:00:00.000Z', '2100-03-01'],
  ['last ms of the last four-digit year', '9999-12-31T23:59:59.999Z', '9999-12-31'],
])

/** Process time zones (EP): UTC, far east (+13/+14), far west (-11), a half-hour offset. */
const ZONES = Object.freeze(['UTC', 'Pacific/Auckland', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/St_Johns'])
/** A reference instant whose local offset is non-zero in every zone but UTC (checks the switch took effect). */
const PROBE = ms('2026-01-01T00:00:00.000Z')

/**
 * Run fn synchronously with process.env.TZ = zone, then restore it. Node re-reads TZ on every assignment and
 * deletion of process.env.TZ; nothing awaits in between, so no other case observes the zone.
 */
function inZone(zone, fn) {
  const previous = process.env.TZ
  process.env.TZ = zone
  try {
    assert.equal(new Date(PROBE).getTimezoneOffset() === 0, zone === 'UTC', 'harness: TZ ' + zone + ' did not take effect')
    return fn()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

/** Seq of turn 1's turn/end in an archive log. */
const firstTurnEnd = (log) => log.find((e) => e.type === REQ.event.turnEnd && e.data.turn === REQ.headTurn).seq
const ownTurn = (n, iso) => turn({ owner: user(['owner line ' + n], 2 * n), replies: [entry(['reply ' + n], undefined, 2 * n + 1)], time: ms(iso) })

/** DT rows: [row, turns, header createdAt (ISO), the date the title must carry]. */
const DATED = Object.freeze([
  ['zero turns: createdAt dates it', [], '2026-12-05T23:59:59.999Z', '2026-12-05'],
  ['one turn on the day after createdAt', [ownTurn(1, '2026-12-06T00:00:00.000Z')], '2026-12-05T23:59:59.999Z', '2026-12-06'],
  ['first turn before midnight, the next after it', [ownTurn(1, '2026-12-05T23:59:59.999Z'), ownTurn(2, '2026-12-06T00:00:00.000Z')], '2026-12-05T08:00:00.000Z', '2026-12-05'],
  ['falling turn times: the first turn, not the earliest', [ownTurn(1, '2026-12-07T10:00:00.000Z'), ownTurn(2, '2026-12-06T10:00:00.000Z')], '2026-12-01T00:00:00.000Z', '2026-12-07'],
  ['across a year boundary', [ownTurn(1, '2026-12-31T23:59:59.999Z'), ownTurn(2, '2027-01-01T00:00:00.000Z')], '2026-12-31T00:00:00.000Z', '2026-12-31'],
  ['a later segment: its own first turn', [ownTurn(3, '2027-01-01T00:00:00.000Z')], '2026-12-31T00:00:00.000Z', '2027-01-01'],
])

/** The DT row whose turns straddle UTC midnight: the most time-zone-sensitive log. */
const ACROSS_MIDNIGHT = DATED[2]

export function registerArchiveTitleCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  t('HT-ATT-EP-01', 'exports', 'archive-events.js exports archiveTitle; HISTORY.archive.title is {prefix \'Fishball\uFF1A\', dateChars 10}', async () => {
    const { archiveTitle } = await archiveModule()
    const { HISTORY } = await moduleOf('constants')
    assert.equal(typeof archiveTitle, 'function')
    assert.deepEqual({ ...HISTORY.archive.title }, { ...REQ.archiveTitle })
    assert.equal(REQ.archiveTitle.prefix.at(-1).codePointAt(0), 0xFF1A, 'harness: the colon is the fullwidth U+FF1A')
  })

  for (const [row, iso, date] of INSTANTS) {
    t('HT-ATT-BVA-01', row, row + ': archiveTitle(' + iso + ') is \'' + titleOf(date) + '\'', async () => {
      const { archiveTitle } = await archiveModule()
      assert.equal(archiveTitle(ms(iso)), titleOf(date))
    })
  }

  for (const zone of ZONES) {
    t('HT-ATT-EP-02', zone, 'process TZ ' + zone + ': every boundary instant gives its UTC date, and archiveEvents gives the same log as under UTC', async () => {
      const { archiveTitle, archiveEvents } = await archiveModule()
      const [, turns, created] = ACROSS_MIDNIGHT
      const header = { ...HEADER, createdAt: ms(created) }
      const underUtc = inZone('UTC', () => archiveEvents(turns, header))
      const { titles, log } = inZone(zone, () => ({ titles: INSTANTS.map(([, iso]) => archiveTitle(ms(iso))), log: archiveEvents(turns, header) }))
      assert.ok(Array.isArray(log), 'archiveEvents is synchronous')
      assert.deepEqual(titles, INSTANTS.map(([, , date]) => titleOf(date)))
      assert.deepEqual(log, underUtc)
    })
  }

  for (const [row, turns, created, date] of DATED) {
    t('HT-ATT-DT-01', row, row + ': exactly one session/title, right after turn 1\'s turn/end, {title \'' + titleOf(date) + '\', messageSeqs [], source user}; DSH accepts the log', async () => {
      const { archiveEvents, archiveTitle } = await archiveModule()
      const header = { ...HEADER, createdAt: ms(created) }
      const log = archiveEvents(turns, header)
      const titles = log.filter((e) => e.type === REQ.event.title)
      assert.equal(titles.length, 1, 'session/title events')
      assert.equal(titles[0].seq, firstTurnEnd(log) + 1)
      assert.deepEqual(titles[0].data, { title: titleOf(date), messageSeqs: [], source: { ...REQ.titleSource } })
      assert.equal(archiveTitle(turns[0]?.time ?? header.createdAt), titleOf(date))
      assert.deepEqual(await dshVerdict(log, header), ACCEPTED)
    })
  }
}
