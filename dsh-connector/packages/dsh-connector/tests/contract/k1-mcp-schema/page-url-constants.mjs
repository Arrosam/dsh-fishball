/**
 * The settings redesign (IMPLEMENTATION.md "Connector", approved 2026-12-06), not inferred from the
 * implementation: a core tool set_page_url({url: string|null}), listed right after set_access_url, that
 * answers {ok: true} or a refusal (forbidden, invalid-arguments). Values below are the requirement's names
 * and fixture arguments.
 */
import { CORE_TOOLS } from './constants.mjs'

export const PAGE_URL_TOOL = Object.freeze({
  key: 'setPageUrl',
  name: 'set_page_url',
  after: 'set_access_url',
  all: CORE_TOOLS,
  refusals: Object.freeze(['forbidden', 'invalid-arguments']),
})

/** Input partitions (EP): the closed {url: string | null}. */
export const PAGE_URL_INPUT = Object.freeze({
  accepted: Object.freeze([
    ['an https URL', { url: 'https://fishball.example/' }],
    ['null (removes the offer)', { url: null }],
    // The schema only types the field; the URL rule is the tool's own (invalid-arguments).
    ['any string', { url: 'not a url' }],
  ]),
  refused: Object.freeze([
    ['url missing', {}],
    ['url a number', { url: 1 }],
    ['url a boolean', { url: true }],
    ['url an object', { url: { href: 'https://fishball.example/' } }],
    ['an extra argument', { url: null, name: 'x' }],
  ]),
})

/** Output partitions (DT): the success shape is exactly {ok: true}; refusals carry a code. */
export const PAGE_URL_OUTPUT = Object.freeze({
  accepted: Object.freeze([
    ['success', { ok: true }],
    ['forbidden', { ok: false, code: 'forbidden' }],
    ['invalid-arguments with a message', { ok: false, code: 'invalid-arguments', message: 'text' }],
  ]),
  refused: Object.freeze([
    ['success with a field', { ok: true, url: 'https://fishball.example/' }],
    ['refusal without code', { ok: false }],
  ]),
})
