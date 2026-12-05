/**
 * The K3 contracts as the K3a cases read them (ported from test/v3/contract/k3-host-services/contracts.mjs
 * without its K3-only data-only checks): one declaration model per owned folder, and the lookups
 * the cases share (a service's members, a member's parameters, an array's element type). Black
 * box: declaration text only (declarations.mjs).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { declarationTexts, folderFiles, model, unwrapPromise } from './declarations.mjs'

const loaded = new Map()

/** {dir, files, texts, m} of one owned folder, read once. */
export function contracts(dir) {
  if (!loaded.has(dir)) {
    const texts = declarationTexts(dir)
    loaded.set(dir, { dir, files: folderFiles(dir), texts, m: model(texts) })
  }
  return loaded.get(dir)
}

/** The owned folder holds at least one declaration file. */
export function needDeclarations(c) {
  assert.ok(fs.existsSync(c.dir), path.relative(process.cwd(), c.dir) + ' does not exist (K3 "Owns")')
  assert.ok(c.texts.size > 0, 'no .d.ts file in ' + c.dir + '; files: ' + c.files.join(', '))
}

/** The members of a named service (found by its Cordis name), asserting it is declared. */
export function serviceMembers(c, service) {
  needDeclarations(c)
  const type = c.m.serviceType(service)
  assert.ok(type, `no declaration of the ${service} service (a Context member or a ${service[0].toUpperCase() + service.slice(1)} type)`)
  const members = c.m.members(type)
  assert.ok(members.size > 0, `${service} resolves to ${JSON.stringify(type)} with no members`)
  return members
}

/** One member, asserted present, a method when `method` is set. */
export function member(members, name, { method = true } = {}) {
  const found = members.get(name)
  assert.ok(found, `no member ${name}; members: ${[...members.keys()].join(', ')}`)
  if (method) assert.ok(found.method, `${name} is not a method: ${found.type}`)
  return found
}

/** A method's parameter list: exactly `params` long, required up to `optionalFrom`, optional from it. */
export function assertParams(found, { params, optionalFrom = params }) {
  const list = found.params.filter((p) => !p.rest)
  assert.equal(list.length, params, `${found.name} parameters: ${JSON.stringify(list.map((p) => p.name + (p.optional ? '?' : '')))}`)
  list.forEach((p, i) => assert.equal(p.optional, i >= optionalFrom, `${found.name} parameter ${i + 1} (${p.name}) optional`))
  return list
}

/** The element type of an array type text (`T[]`, `readonly T[]`, `Array<T>`, `ReadonlyArray<T>`). */
export function elementType(type) {
  const t = unwrapPromise(type).replace(/^readonly\s+/, '')
  const generic = /^(?:Readonly)?Array\s*<([\s\S]*)>$/.exec(t)
  if (generic) return generic[1].trim()
  return t.endsWith('[]') ? t.slice(0, -2).trim().replace(/^\(([\s\S]*)\)$/, '$1') : null
}
