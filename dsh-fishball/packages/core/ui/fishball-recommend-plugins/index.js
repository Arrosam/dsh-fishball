import { recommendedList } from 'fishball-shared/recommended'

/**
 * Node half of the Fishball Recommended tab (V2 RP). Core's patch mounts it in a standalone Fishball
 * DSH only: in an instance-run child the row is off (DESIGN §28), since only the main DSH installs
 * there. A main DSH that hosts an instance has neither. Its one job is serving
 * the fixed curated list from fishball-shared's recommended module (core's persona reads it too), so
 * the browser half carries no second copy of it.
 */
export const name = 'fishball-recommend-plugins'
export const inject = ['connection']

const ROUTE = Object.freeze({
  path: '/api/fishball/recommended',
  method: 'GET',
  requestBody: 'buffered',
  ok: 200,
  headers: Object.freeze({ 'content-type': 'application/json', 'cache-control': 'no-store' }),
})

/**
 * GET /api/fishball/recommended -> 200 {highlighted, categories} (recommendedList()). Native
 * authentication precedes the handler; only the child's own owner Peers reach it.
 */
export function apply(ctx) {
  ctx.connection.fetch.register({
    path: ROUTE.path,
    methods: [ROUTE.method],
    requestBody: ROUTE.requestBody,
    async fetch() {
      return new Response(JSON.stringify(recommendedList()), { status: ROUTE.ok, headers: ROUTE.headers })
    },
  })
}
