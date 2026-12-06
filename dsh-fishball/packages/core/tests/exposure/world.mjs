/**
 * The exposure area's worlds: a booted Fishball DSH with core (the wire area's multiWorld: ../wire/world.mjs,
 * standalone or a hosted stand-in child whose parent is a fake target DSH), and a fake site for the Exposed URL
 * Test: a local HTTP server whose page answer the case scripts, and which forwards every other request (the
 * client script a Fishball page loads) to the booted DSH, as a tunnel in front of it would, or answers it 404
 * (a site that is not this Fishball). Every request the site gets is recorded with its headers.
 */
import http from 'node:http'
import { after } from 'node:test'
import { NATIVE_MANAGER } from '../support/core-world.mjs'
import { multiWorld } from '../wire/world.mjs'
import { FIXTURE, HTTP, ROUTE, SETTING } from './constants.mjs'

const sites = []
after(async () => { for (const site of sites.splice(0)) await site.stop() })

/** The core row's initial settings with an Exposed URL stored (or none). */
export const coreConfig = (url) => ({ ...NATIVE_MANAGER, ...(url === undefined ? {} : { [SETTING.url[0]]: { [SETTING.url[1]]: url } }) })
/**
 * A world factory with an Exposed URL stored before the first start: open({child, handoff, expect}) boots it
 * standalone, or as a hosted stand-in child of child.targetUrl (../wire/world.mjs).
 */
export const exposureWorld = (url) => multiWorld({ coreConfig: coreConfig(url) })

/** Writes one of core's settings (a set, or an unset for undefined) through DSH's settings mutate. */
export async function setSetting(w, at, value) {
  const op = value === undefined ? { op: 'unset', path: [...at] } : { op: 'set', path: [...at], value }
  const saved = await w.h.call('mutate', { ns: SETTING.namespace, ops: [op] })
  if (saved?.ok !== true) throw new Error('mutate refused: ' + JSON.stringify(saved))
}
/** GET api/fishball/exposure. */
export const readExposure = (w) => w.h.request(ROUTE.read)
/** POST api/fishball/exposure/test {url} (body as given). */
export const testExposure = (w, body) => w.h.request(ROUTE.test, { method: ROUTE.post, body })

/**
 * A fake site on 127.0.0.1 (an http loopback URL the rule accepts). script: {page: {status, headers} | 'hang'},
 * marker: 'forward' (to the DSH at origin) | a status. Answers {url, requests, script, stop}.
 */
export async function fakeSite(origin) {
  const site = { requests: [], script: { page: { status: HTTP.ok, headers: {} }, marker: 'forward' }, hanging: [] }
  const server = http.createServer(async (req, res) => {
    site.requests.push({ method: req.method, path: req.url, headers: { ...req.headers } })
    if (req.url === '/') {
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
