export const NAMESPACE = 'fishball-board'

export const STATUS = Object.freeze({
  todo: 'todo',
  inProgress: 'in_progress',
  waiting: 'waiting',
  paused: 'paused',
  done: 'done',
  dropped: 'dropped',
})

const OPEN_STATUSES = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.waiting, STATUS.paused])
const ALL_STATUSES = Object.freeze(Object.values(STATUS))

// Equality permits note/link edits. B2 owns transition validation, using this table.
export const TRANSITIONS = Object.freeze({
  new: OPEN_STATUSES,
  ...Object.fromEntries(OPEN_STATUSES.map(status => [status, ALL_STATUSES])),
  [STATUS.done]: Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.done]),
  [STATUS.dropped]: Object.freeze([STATUS.todo, STATUS.dropped]),
})

export const BOARD_LIMITS = Object.freeze({
  titleChars: 120,
  noteChars: 500,
  cards: 300,
  links: 8,
  // U19: a projection window for closed cards, never an archive deletion age. A closed card is
  // visible while less than this many days (STORAGE.millisecondsPerDay each) have passed since it
  // closed, and archived at exactly the edge (PLAT-BVA-01 K, W3 Q-24; K1 left it to the board).
  visibilityDays: 30,
  search: Object.freeze({
    queryMinChars: 1,
    queryMaxChars: 200,
    limitMin: 1,
    limitMax: 50,
    limitDefault: 20,
  }),
})

export const RELATION = Object.freeze({
  about: 'about',
  source: 'source',
  blocks: 'blocks',
})

export const REFUSAL = Object.freeze({
  boardUnavailable: 'board-unavailable',
  invalidInput: 'invalid-input',
  cardMissing: 'card-missing',
  unknownCard: 'unknown-card',
  badTransition: 'bad-transition',
  duplicateTitle: 'duplicate-title',
  waitingTarget: 'waiting-target',
  linkInvalid: 'link-invalid',
  boardFull: 'board-full',
  notManager: 'not-manager',
  notClosed: 'not-closed',
})

/** The system-prompt order of board_search's guide section (search.js), the board's only section. */
export const CONTEXT_ORDER = Object.freeze({ guide: 10210 })

/** R-FB-06: the one line a board row logs when fishball-core is not there. */
export const LOG = Object.freeze({ coreMissing: 'fishball-core-missing' })
