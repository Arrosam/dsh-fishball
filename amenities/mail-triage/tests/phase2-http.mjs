export const ENDPOINT = '/api/fishball/mail-triage/settings'
const HOST = '127.0.0.1:1234'
const ORIGIN = 'http://' + HOST
export const OWNER_BROWSER = Object.freeze({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' })
export const DENIED = 403

export function fakeOwnerConnection() {
  const routes = new Map()
  return {
    get route() { return routes.get(ENDPOINT) },
    connection: {
      requestRejection: ({ headers }) => headers.get('host') !== HOST || (headers.has('origin') && headers.get('origin') !== ORIGIN) ? DENIED : undefined,
      fetch: { register(value) { routes.set(value.path, value); return () => { routes.delete(value.path) } } },
    },
    // DSH authenticates the principal before dispatch; this seam exercises plugin-level origin checks.
    async request(payload, { browser = OWNER_BROWSER, path = ENDPOINT } = {}) {
      const headers = { host: HOST, ...browser }
      const response = await routes.get(path).fetch(new Request('http://dsh.internal' + path, payload === undefined
        ? { headers }
        : { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(payload) }))
      return { headers: response.headers, status: response.status, body: await response.json() }
    },
  }
}
