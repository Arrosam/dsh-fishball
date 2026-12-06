/**
 * The exposure area's worlds: a booted Fishball DSH with core (the wire area's multiWorld: ../wire/world.mjs,
 * standalone or a hosted stand-in child whose parent is a fake target DSH), and a fake site for the Test: a local
 * HTTP server whose page answer the case scripts, and which forwards every other request (the client script a
 * Fishball page loads) to the booted DSH, as a tunnel in front of it would, or answers it itself (a site that is
 * not this Fishball). Every request the site gets is recorded with its path, query included, and headers.
 */
import http from 'node:http'
import { after } from 'node:test'
import { NATIVE_MANAGER } from '../support/core-world.mjs'
import { multiWorld } from '../wire/world.mjs'
import { FIXTURE, HTTP, ROUTE, SETTING } from './constants.mjs'

const sites = []
after(async () => { for (const site of sites.splice(0)) await site.stop() })

/** A value at a settings path, as a nested object. */
const at = (path, value) => path.reduceRight((inner, key) => ({ [key]: inner }), value)
/**
 * A world factory with core's settings stored before the first start: `stored` is a list of [path, value];
 * open({child, handoff, expect}) boots it standalone, or as a hosted stand-in child of child.targetUrl.
 */
export const exposureWorld = (stored = []) => multiWorld({ coreConfig: Object.assign({}, NATIVE_MANAGER, ...stored.map(([path, value]) => at(path, value))) })

/** Writes one of core's settings through DSH's settings mutate. */
export async function setSetting(w, path, value) {
  const saved = await w.h.call('mutate', { ns: SETTING.namespace, ops: [{ op: 'set', path: [...path], value }] })
  if (saved?.ok !== true) throw new Error('mutate refused: ' + JSON.stringify(saved))
}
/** POST api/fishball/exposure/test {url} (body as given). */
export const testExposure = (w, body) => w.h.request(ROUTE.test, { method: ROUTE.post, body })

/**
 * A fake site on 127.0.0.1. script: {page: {status, headers} | 'hang', pagePath, marker: 'forward' (to the DSH
 * at origin) | a status}. Answers {url, requests, script, stop}.
 */
export async function fakeSite(origin) {
  const site = { requests: [], script: { page: { status: HTTP.ok, headers: {} }, pagePath: '/', marker: 'forward' }, hanging: [] }
  const server = http.createServer(async (req, res) => {
    site.requests.push({ method: req.method, path: req.url, headers: { ...req.headers } })
    if (new URL(req.url, site.url).pathname === site.script.pagePath) {
      const page = site.script.page
      if (page === 'hang') { site.hanging.push(res); return }
      res.writeHead(page.status, page.headers)
      res.end()
      return
    }
    if (site.script.marker !== 'forward') { res.writeHead(site.script.marker); res.end(); return }
    const answer = await fetch(origin + req.url, { method: req.method, redirect: 'manual' }).catch(() => undefined)
    res.writeHead(answer?.status ?? HTTP.notFound)
    res.end()
  })
  await new Promise((resolve) => server.listen(0, FIXTURE.site, resolve))
  site.url = 'http://' + FIXTURE.site + ':' + server.address().port + '/'
  site.stop = () => { for (const res of site.hanging.splice(0)) res.destroy(); return new Promise((resolve) => server.close(resolve)) }
  sites.push(site)
  return site
}

/** A loopback URL nobody listens on (a port opened and closed again). */
export async function closedUrl() {
  const server = http.createServer()
  await new Promise((resolve) => server.listen(0, FIXTURE.site, resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return 'http://' + FIXTURE.site + ':' + port + '/'
}
