/**
 * HT-ATT: the history title of owner decision Q6 (refined; ARCHITECTURE.md §7 Q6, §2.2 "the archive title is an
 * event of archiveEvents"): archive-events.js historyTitle(time) and HISTORY.title {prefix, isoChars, utc}. Every
 * history session's title is the fixed text 'Fishball：' (fullwidth colon U+FF1A) and its start as ISO 8601 UTC to
 * the second, YYYY-MM-DDTHH:MM:SSZ (milliseconds dropped); an archive starts at its first turn's time (zero turns:
 * header.createdAt), so a re-planned archive keeps its digest whatever the process time zone. The successor's title
 * is HT-SST's. Black box: the module is imported bound to the current DSH; expected titles are literals.
 *
 * Techniques: BVA (second, minute, UTC midnight, year, leap-day and epoch edges with .000 / .001 / .999 ms, the
 * last four-digit year), EP (process time zones east and west of UTC, a half-hour offset), DT (which time starts
 * the archive: zero turns, first turn after createdAt, turns across midnight, falling turn times, a later segment).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { HEADER, REQ, dshVerdict, entry, moduleOf, turn, user } from './b2-fixtures.mjs'

const ACCEPTED = Object.freeze({ create: undefined, stored: undefined })
const archiveModule = () => moduleOf('archive-events')
/** Expected title of a literal 'YYYY-MM-DDTHH:MM:SS' (the UTC designator is HISTORY.title's). */
const titleOf = (stamp) => REQ.historyTitle.prefix + stamp + REQ.historyTitle.utc
const ms = (iso) => Date.parse(iso)

/** BVA rows: [row, instant (ISO, UTC), its expected UTC stamp to the second (milliseconds dropped, never rounded)]. */
const INSTANTS = Object.freeze([
  ['epoch', '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:00'],
  ['1 ms before the epoch', '1969-12-31T23:59:59.999Z', '1969-12-31T23:59:59'],
  ['the owner\'s example', '2026-12-06T03:52:00.000Z', '2026-12-06T03:52:00'],
  ['first ms of a second', '2026-12-06T03:52:07.000Z', '2026-12-06T03:52:07'],
  ['second ms of a second', '2026-12-06T03:52:07.001Z', '2026-12-06T03:52:07'],
  ['last ms of a second', '2026-12-06T03:52:07.999Z', '2026-12-06T03:52:07'],
  ['last ms of a minute', '2026-12-06T03:52:59.999Z', '2026-12-06T03:52:59'],
  ['last ms of a day', '2026-12-05T23:59:59.999Z', '2026-12-05T23:59:59'],
  ['first ms of the next day', '2026-12-06T00:00:00.000Z', '2026-12-06T00:00:00'],
  ['last ms of a year', '1999-12-31T23:59:59.999Z', '1999-12-31T23:59:59'],
  ['first ms of a year', '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00'],
  ['last ms of a leap day', '2024-02-29T23:59:59.999Z', '2024-02-29T23:59:59'],
  ['first ms after a leap day', '2024-03-01T00:00:00.000Z', '2024-03-01T00:00:00'],
  ['last ms of Feb 28 in a non-leap century', '2100-02-28T23:59:59.999Z', '2100-02-28T23:59:59'],
  ['first ms of Mar 1 in a non-leap century', '2100-03-01T00:00:00.000Z', '2100-03-01T00:00:00'],
  ['last ms of the last four-digit year', '9999-12-31T23:59:59.999Z', '9999-12-31T23:59:59'],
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

/** DT rows: [row, turns, header createdAt (ISO), the stamp the title must carry]. */
const DATED = Object.freeze([
  ['zero turns: createdAt starts it', [], '2026-12-05T23:59:59.999Z', '2026-12-05T23:59:59'],
  ['one turn 1 ms after createdAt', [ownTurn(1, '2026-12-06T00:00:00.000Z')], '2026-12-05T23:59:59.999Z', '2026-12-06T00:00:00'],
  ['first turn before midnight, the next after it', [ownTurn(1, '2026-12-05T23:59:59.999Z'), ownTurn(2, '2026-12-06T00:00:00.000Z')], '2026-12-05T08:00:00.000Z', '2026-12-05T23:59:59'],
  ['falling turn times: the first turn, not the earliest', [ownTurn(1, '2026-12-07T10:00:00.500Z'), ownTurn(2, '2026-12-06T10:00:00.000Z')], '2026-12-01T00:00:00.000Z', '2026-12-07T10:00:00'],
  ['across a year boundary', [ownTurn(1, '2026-12-31T23:59:59.999Z'), ownTurn(2, '2027-01-01T00:00:00.000Z')], '2026-12-31T00:00:00.000Z', '2026-12-31T23:59:59'],
  ['a later segment: its own first turn', [ownTurn(3, '2027-01-01T00:00:00.000Z')], '2026-12-31T00:00:00.000Z', '2027-01-01T00:00:00'],
])

/** The DT row whose turns straddle UTC midnight: the most time-zone-sensitive log. */
const ACROSS_MIDNIGHT = DATED[2]

export function registerArchiveTitleCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  t('HT-ATT-EP-01', 'exports', 'archive-events.js exports historyTitle; HISTORY.title is {prefix \'Fishball\uFF1A\', isoChars 19, utc Z}', async () => {
    const { historyTitle } = await archiveModule()
    const { HISTORY } = await moduleOf('constants')
    assert.equal(typeof historyTitle, 'function')
    assert.deepEqual({ ...HISTORY.title }, { ...REQ.historyTitle })
    assert.equal(REQ.historyTitle.prefix.at(-1).codePointAt(0), 0xFF1A, 'harness: the colon is the fullwidth U+FF1A')
  })

  for (const [row, iso, stamp] of INSTANTS) {
    t('HT-ATT-BVA-01', row, row + ': historyTitle(' + iso + ') is \'' + titleOf(stamp) + '\'', async () => {
      const { historyTitle } = await archiveModule()
      assert.equal(historyTitle(ms(iso)), titleOf(stamp))
    })
  }

  for (const zone of ZONES) {
    t('HT-ATT-EP-02', zone, 'process TZ ' + zone + ': every boundary instant gives its UTC stamp, and archiveEvents gives the same log as under UTC', async () => {
      const { historyTitle, archiveEvents } = await archiveModule()
      const [, turns, created] = ACROSS_MIDNIGHT
      const header = { ...HEADER, createdAt: ms(created) }
      const underUtc = inZone('UTC', () => archiveEvents(turns, header))
      const { titles, log } = inZone(zone, () => ({ titles: INSTANTS.map(([, iso]) => historyTitle(ms(iso))), log: archiveEvents(turns, header) }))
      assert.ok(Array.isArray(log), 'archiveEvents is synchronous')
      assert.deepEqual(titles, INSTANTS.map(([, , stamp]) => titleOf(stamp)))
      assert.deepEqual(log, underUtc)
    })
  }

  for (const [row, turns, created, stamp] of DATED) {
    t('HT-ATT-DT-01', row, row + ': exactly one session/title, right after turn 1\'s turn/end, {title \'' + titleOf(stamp) + '\', messageSeqs [], source user}; DSH accepts the log', async () => {
      const { archiveEvents, historyTitle } = await archiveModule()
      const header = { ...HEADER, createdAt: ms(created) }
      const log = archiveEvents(turns, header)
      const titles = log.filter((e) => e.type === REQ.event.title)
      assert.equal(titles.length, 1, 'session/title events')
      assert.equal(titles[0].seq, firstTurnEnd(log) + 1)
      assert.deepEqual(titles[0].data, { title: titleOf(stamp), messageSeqs: [], source: { ...REQ.titleSource } })
      assert.equal(historyTitle(turns[0]?.time ?? header.createdAt), titleOf(stamp))
      assert.deepEqual(await dshVerdict(log, header), ACCEPTED)
    })
  }
}
