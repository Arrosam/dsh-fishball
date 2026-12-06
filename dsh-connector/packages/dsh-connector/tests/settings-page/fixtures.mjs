/**
 * Fixture token lists and pair states for the settings-page areas (fixture data, not product values), and the
 * helpers that read a token list out of the world's writes.
 */
import { PAGE, WORLD } from '../support/settings-constants.mjs'

const item = (key, label, extra = {}) => Object.freeze({ label, enabled: true, key, ...extra })

/** Two paired agents (one connected, one offline) and two unused tokens, in this settings order. */
export const TOKENS = Object.freeze({
  list: Object.freeze([item('fbtest-nav', 'Navigator'), item('fbtest-laptop', 'Laptop'), item('fbtest-spare', 'Spare'), item('fbtest-ci', 'CI runner')]),
  pairs: Object.freeze({
    'fbtest-nav': Object.freeze({ id: 'nav-1', name: 'Pathfinder', connected: true }),
    'fbtest-laptop': Object.freeze({ id: 'laptop-1', name: 'Desk agent', connected: false }),
  }),
  groups: Object.freeze({ connected: Object.freeze(['fbtest-nav']), offline: Object.freeze(['fbtest-laptop']), unused: Object.freeze(['fbtest-spare', 'fbtest-ci']) }),
})

/** `n` unused tokens (BVA on a group's length). */
export const unusedTokens = (n) => Array.from({ length: n }, (_, i) => item('fbtest-unused-' + i, 'Unused ' + i))

/** The connector's settings value holding `list`. */
export const withTokens = (list = TOKENS.list, rest = {}) => ({ [WORLD.tokensField]: list.map((i) => ({ ...i })), ...rest })

/** The token lists the page wrote, one per write (each write is one set of the whole list). */
export const listWrites = (w) => w.writes().map(({ ops }) => {
  if (ops.length !== 1 || ops[0].op !== WORLD.op.set || ops[0].path.join() !== WORLD.tokensField) return { other: ops }
  return ops[0].value
})

/** The row keys a group shows (its rows in tree order). */
export const groupRows = (v, id) => v.byAttr(PAGE.attr.row, undefined, v.one(v.byAttr(PAGE.attr.group, id), 'group ' + id)).filter((n) => v.shown(n)).map((n) => n.props[PAGE.attr.row])
export const groupIds = (v) => v.byAttr(PAGE.attr.group).map((n) => n.props[PAGE.attr.group])
